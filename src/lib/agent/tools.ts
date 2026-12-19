import type Anthropic from "@anthropic-ai/sdk";
import policyFile from "../../../data/policies.json" with { type: "json" };
import standards from "../../../data/income-standards.json" with { type: "json" };
import { groupByDocument, separateConflicts, findConflicts, type PlannedPolicy } from "../plan/plan.ts";
import { countRemaining, pickCandidates, rankQuestions } from "../policy/candidates.ts";
import {
  judgePolicy, judgeCondition, judgeRule, profileKey, type Condition, type IncomeStandards, type JudgeContext,
  type Policy, type PolicyStatus, type Rule,
} from "../policy/eligibility.ts";
import { canApplyNow, judgeWindow, type Now, type Period, type PolicyWindow, type WindowStatus } from "../policy/window.ts";
import { LIMITS, checkQuestion, type KnownConditions } from "./guard.ts";
import { KEY_LABELS, describeAnswer, describeValue, toProfile, type AgentState } from "./profile.ts";

export interface AppPolicy extends Policy, PlannedPolicy {
  name: string;
  purposes: string[];
  // answeredBy: the item is left out once the person gave this answer (for example 구직등록 = 예).
  checkBeforeApply: { label: string; answeredBy?: { key: string; value: unknown } }[];
  window: PolicyWindow & { currentNotice?: Period & { rule?: Rule } };
  apply: { url: string | null };
}

export const POLICIES = policyFile.policies as unknown as AppPolicy[];

export interface ToolEnv {
  now: Now;
  context: JudgeContext;
}

export const makeEnv = (now: Now): ToolEnv => ({ now, context: { today: now.date, standards: standards as unknown as IncomeStandards } });

const labelOf = (condition: Condition) => KEY_LABELS[profileKey(condition)] ?? profileKey(condition);
const unique = (items: string[]) => [...new Set(items)];

// Conditions to check, leaving out ones the person already answered: an answered condition can stay unknown only
// because of another one (청년월세 keeps the person's home unknown while marriage is unknown). If nothing else is
// left, the answered ones are what the agency has to decide, so they stay.
function unknownToCheck(conditions: Condition[], profile: Record<string, unknown>): string[] {
  // Not the household head yet, where a head-to-be also counts: the planned case is what is left to check.
  const planned = conditions.filter((condition) => condition.type === "householdHead" && condition["orPlanned"] === true && profile["householdHead"] === false);
  const rest = conditions.filter((condition) => !planned.includes(condition));
  const open = rest.filter((condition) => profile[profileKey(condition)] === undefined);
  const shown = open.length > 0 || planned.length > 0 ? open : rest;
  return unique([...(planned.length > 0 ? [PLANNED_HEAD] : []), ...shown.map(labelOf)]);
}

const PLANNED_HEAD = "대출 실행 1개월 안에 세대주가 될 예정인지";

// Reasons said as what to do rather than as the answer, where the answer may have been read from other answers.
const UNMET_REASONS: Record<string, string> = {
  registeredAtResidence: "지금 사는 집으로 전입신고를 해야 신청할 수 있어요",
};

export function candidatesOf(state: AgentState): AppPolicy[] {
  return pickCandidates(POLICIES, state.purpose);
}

export function judgeAll(state: AgentState, env: ToolEnv) {
  const profile = toProfile(state);
  return candidatesOf(state).map((policy) => {
    const result = judgePolicy(policy, profile, env.context);
    return {
      id: policy.id,
      name: policy.name,
      status: result.status,
      unmet: unique(result.unmet.map((condition) => UNMET_REASONS[profileKey(condition)] ?? describeAnswer(profileKey(condition), profile as Record<string, unknown>, env.now.date))),
      unknown: unknownToCheck(result.unknown, profile as Record<string, unknown>),
      exceptFor: result.exceptFor ? unique(result.exceptFor.flatMap(({ oneOf }) => oneOf ?? [])) : [],
    };
  });
}

// Questions the guard would allow, best first.
export function rankFor(state: AgentState, env: ToolEnv) {
  const known = toProfile(state) as KnownConditions;
  return rankQuestions(candidatesOf(state), toProfile(state), env.context, state.unknown)
    .filter(({ key }) => checkQuestion(key, known).allowed);
}

export function remainingOf(state: AgentState, env: ToolEnv): number {
  return countRemaining(candidatesOf(state), toProfile(state), env.context);
}

// What Claude sees at each request.
export function snapshot(state: AgentState, env: ToolEnv, mustFinish: string | null) {
  return {
    today: env.now.date,
    purpose: state.purpose === "housing" ? "주거" : "취업",
    known: Object.entries(state.conditions).map(([key, { value, quote }]) => ({
      key, label: KEY_LABELS[key] ?? key, value: describeValue(key, value), quote,
    })),
    saidUnknown: state.unknown,
    policies: judgeAll(state, env),
    questionRanking: rankFor(state, env).slice(0, 8).map(({ key, changes, outcomes }) => ({
      key,
      label: KEY_LABELS[key] ?? key,
      changes,
      remainingAfterAnswer: { least: Math.min(...outcomes.map(({ remaining }) => remaining)), most: Math.max(...outcomes.map(({ remaining }) => remaining)) },
    })),
    remainingCandidates: remainingOf(state, env),
    questionsLeft: LIMITS.questions - state.counts.questions,
    callsLeft: LIMITS.calls - state.counts.calls,
    mustFinish,
  };
}

const conditionItem = {
  type: "object",
  properties: {
    key: { type: "string", description: "조건 이름. 판단 규칙의 조건 목록에 있는 이름만" },
    value: { description: "조건 값. 형식은 판단 규칙의 조건 목록을 따른다" },
    quote: { type: "string", description: "사용자 글에서 그대로 복사한 근거 문장" },
  },
  required: ["key", "value", "quote"],
};

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "record_conditions",
    description: "사용자가 직접 쓴 글에서 조건을 뽑아 근거 문장과 함께 기록한다. 근거가 글에 없거나 값이 형식에 맞지 않으면 코드가 버린다.",
    input_schema: { type: "object", properties: { conditions: { type: "array", items: conditionItem } }, required: ["conditions"] },
  },
  {
    name: "find_candidates",
    description: "목적에 맞는 후보 정책 번호와 이름을 받는다.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "check_eligibility",
    description: "지금 아는 조건으로 정책별 판정(받을 가능성 높음/확인 필요/해당 없음)과 미충족·모르는 조건을 받는다.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "rank_questions",
    description: "아직 모르는 조건마다 결과가 바뀌는 정책 수와 답별 남은 후보 수를 받는다.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "ask_user",
    description: "사용자에게 질문 하나를 보낸다. key는 질문 순위에 있는 조건이어야 한다. 답 선택지는 코드가 붙인다. 코드 규칙에 어긋나면 막히고 이유를 돌려받는다.",
    input_schema: {
      type: "object",
      properties: {
        key: { type: "string", description: "알고 싶은 조건 이름" },
        question: { type: "string", description: "짧은 존댓말 질문 한 문장" },
        reason: { type: "string", description: "이 조건을 고른 이유 한 줄" },
      },
      required: ["key", "question", "reason"],
    },
  },
  {
    name: "plan_application",
    description: "정책 번호 목록의 중복 수혜 충돌과 서류가 겹치는 묶음을 받는다.",
    input_schema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } } }, required: ["ids"] },
  },
  {
    name: "finish",
    description: "결과 설명과 신청 순서를 낸다. 분류와 링크는 코드가 붙인다.",
    input_schema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        explanations: {
          type: "array",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" } }, required: ["id", "text"] },
        },
        order: {
          type: "array",
          items: { type: "object", properties: { id: { type: "string" }, reason: { type: "string" } }, required: ["id", "reason"] },
        },
      },
      required: ["summary", "explanations", "order"],
    },
  },
];

// Every condition name and value format, appended to the judgment rules.
export const CONDITION_GUIDE = `## 조건 목록 (record_conditions와 ask_user의 key)

- age: 만 나이 숫자. birthDate: "YYYY-MM-DD"
- militaryMonths: 군 복무 개월 수(0이면 안 함)
- registeredRegion: 주민등록 주소지, livingRegion: 실제 사는 곳. 값은 글에 쓴 지명 그대로(예: "세종", "천안", "대전 유성구")
- studentStatus: highSchool(고등학교 재학·졸업예정) / enrolled(대학 재학) / onLeave(대학 휴학) / expectedGraduate(대학 졸업예정) / graduated(졸업·중퇴) / remoteUniversity(방송통신대·사이버대 재학) / none(학생 아님)
- schoolYear: {school: university|college|highSchool, length: 수업연한, year: 학년}
- schoolRegion: sejong / other / none
- timeSinceGraduation: within2Years / over2Years
- jobStatus: unemployed(일 안 함) / under30Hours(주 30시간 미만) / over30Hours(주 30시간 이상) / selfEmployed(사업자·프리랜서)
- inactivePeriod: 일·학교·직업훈련을 모두 쉰 개월 {from, to}(to가 null이면 그 이상)
- businessPeriod: under1Year / atLeast1Year
- maritalStatus: single / married
- rentType: jeonse(전세) / semiJeonse(반전세) / monthly(월세) / dormitory(기숙사) / none(빌린 집 없음)
- 예/아니요(true/false): jobSeekerRegistered, sejongCompanyInterview, largeCompanyRegularJob, businessRegistered, homeless.self(본인 집 없음), homeless.household(세대원 모두 집 없음), separateFromParents, householdHead, registeredAtResidence(사는 집에 전입신고), depositInsured
- 금액 구간 {over, upTo}(원, over 초과 upTo 이하, upTo가 null이면 그 이상, 없으면 {over:-1, upTo:0}):
  personalIncome.self(본인 연 소득), personalIncome.couple(부부 연 소득), assets.self / assets.couple / assets.household / assets.withParents(총자산),
  carValue.self / carValue.household / carValue.withParents(자동차 가액), deposit(보증금), monthlyRent(월세), annualSales(1년 매출)
- 가구 소득 {size: 가구원 수 1~7(7은 7명 이상), monthly: 월 소득 구간}: householdIncome.own(본인 가구), householdIncome.withParents(부모 포함), householdIncome.healthInsurance(건강보험 기준 가구)
- receivingBenefit: 받고 있다고 말한 것의 목록. publicRental, youthRentSupport, housingFundLoan, jeonseLoan, mortgage, studentLoan, unemploymentBenefit, jobSupportWithin6Months, jobSeekingAllowance, otherTrainingSupport, kosafMeritScholarship
- sensitiveStatus: 사용자가 먼저 말한 것의 목록. careLeaver(자립준비청년·보호종료), youthFacility, northKoreanDefector, humidifierVictim, basicLivelihood(기초생활수급), singleParentFamily(한부모), nearPoor(차상위), disability
`;

export function runCodeTool(name: string, input: Record<string, unknown>, state: AgentState, env: ToolEnv): unknown {
  if (name === "find_candidates") return candidatesOf(state).map(({ id, name: policyName }) => ({ id, name: policyName }));
  if (name === "check_eligibility") return judgeAll(state, env);
  if (name === "rank_questions") return rankFor(state, env).map(({ key, changes, outcomes }) => ({ key, changes, outcomes: outcomes.length }));
  if (name === "plan_application") {
    const ids = Array.isArray(input["ids"]) ? (input["ids"] as unknown[]) : [];
    const chosen = POLICIES.filter(({ id }) => ids.includes(id));
    return { conflicts: findConflicts(chosen).map(({ ids: pair, quote }) => ({ ids: pair, quote })), documentGroups: groupByDocument(chosen) };
  }
  throw new Error(`Not a code tool: ${name}`);
}

export interface PolicyOutcome {
  id: string;
  name: string;
  status: PolicyStatus;
  unmet: string[];
  unknown: string[];
  exceptFor: string[];
  checkBeforeApply: string[];
  window: WindowStatus;
  applyNowUrl: string | null;
  explanation: string | null;
}

export interface FinalResult {
  summary: string | null;
  // Why the result came early, in plain words (for example the call limit). Set by the loop.
  notice: string | null;
  policies: PolicyOutcome[];
  order: { id: string; reason: string | null }[];
  together: string[];
  alternatives: { id: string; insteadOf: string[]; quote: string }[];
  documentGroups: { documentId: string; policyIds: string[] }[];
}

interface FinishInput {
  summary?: unknown;
  explanations?: unknown;
  order?: unknown;
}

const URL_PATTERN = /(https?:\/\/|www\.)\S+/gi;
const clean = (text: unknown) => (typeof text === "string" ? text.replace(URL_PATTERN, "").replace(/\s{2,}/g, " ").trim() : null);

// Builds the result from code judgments. Claude's text only fills explanations and order.
export function buildResult(state: AgentState, env: ToolEnv, finish: FinishInput | null): FinalResult {
  const profile = toProfile(state);
  const judgments = judgeAll(state, env);
  const policies = candidatesOf(state);
  const pairs = (value: unknown) =>
    (Array.isArray(value) ? value : []).filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null);
  const explanations = new Map(pairs(finish?.explanations).map((item) => [String(item["id"]), clean(item["text"])]));

  const outcomes: PolicyOutcome[] = policies.map((policy, index) => {
    const judged = judgments[index]!;
    const notice = policy.window.currentNotice;
    const noticeVerdict = notice?.rule ? judgeRule(notice.rule, (condition) => judgeCondition(condition, profile, env.context)) : "met";
    const meetsNotice = judged.status === "likely" && noticeVerdict === "met"
      ? true
      : judged.status !== "notEligible" && noticeVerdict !== "unmet" ? "unconfirmed" as const : false;
    const window = judgeWindow(policy.window, env.now, meetsNotice);
    return {
      ...judged,
      checkBeforeApply: judged.status === "notEligible" ? [] : policy.checkBeforeApply
        .filter(({ answeredBy }) => !answeredBy || (profile as Record<string, unknown>)[answeredBy.key] !== answeredBy.value)
        .map(({ label }) => label),
      window,
      applyNowUrl: canApplyNow(window) && judged.status !== "notEligible" ? policy.apply.url : null,
      explanation: explanations.get(policy.id) ?? null,
    };
  });

  const open = new Set(outcomes.filter(({ status }) => status !== "notEligible").map(({ id }) => id));
  const proposed = pairs(finish?.order).map((item) => ({ id: String(item["id"]), reason: clean(item["reason"]) }));
  const dropped = proposed.filter(({ id }) => !open.has(id) && policies.some((policy) => policy.id === id));
  state.counts.changedClassifications += dropped.length;
  const order = [
    ...proposed.filter(({ id }, index) => open.has(id) && proposed.findIndex((other) => other.id === id) === index),
    ...outcomes.filter(({ id }) => open.has(id) && !proposed.some((item) => item.id === id)).map(({ id }) => ({ id, reason: null })),
  ];
  const ordered = order.map(({ id }) => policies.find((policy) => policy.id === id)!);
  const { together, alternatives } = separateConflicts(ordered);
  const conflicts = findConflicts(ordered);
  return {
    summary: clean(finish?.summary),
    notice: null,
    policies: outcomes,
    order,
    together,
    alternatives: alternatives.map(({ id, insteadOf }) => ({
      id, insteadOf, quote: conflicts.find(({ ids }) => ids.includes(id) && insteadOf.some((other) => ids.includes(other)))?.quote ?? "",
    })),
    documentGroups: groupByDocument(ordered),
  };
}
