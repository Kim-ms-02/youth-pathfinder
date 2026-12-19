import policyList from "../../../data/policy-list.json" with { type: "json" };
import { ageOn, birthRangeFromAge, type BirthRange } from "../policy/age.ts";
import type { IncomeRange, Profile } from "../policy/eligibility.ts";
import { buildRegionIndex, resolvePlace, type Place } from "../policy/policyList.ts";
import { LIMITS } from "./guard.ts";

export type Purpose = "housing" | "job";
export type Source = "input" | "answer";

export interface ConditionEntry {
  value: unknown;
  /** The person's own words, or the chip they chose. */
  quote: string;
  source: Source;
}

export interface AskedQuestion {
  key: string;
  text: string;
  reason: string;
  answer: string | null;
  remainingBefore: number;
  remainingAfter: number | null;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
}

export interface AgentState {
  purpose: Purpose;
  /** Everything the person wrote in their own words. Quotes must come from here. */
  texts: string[];
  conditions: Record<string, ConditionEntry>;
  unknown: string[];
  questions: AskedQuestion[];
  counts: {
    questions: number;
    calls: number;
    blocked: Record<string, number>;
    droppedConditions: number;
    changedClassifications: number;
    /** Questions the code asked after two blocked questions in a row. Included in `questions`. */
    codeChosenQuestions: number;
  };
  usage: Usage;
  status: "running" | "waiting" | "done" | "failed";
}

export interface ConditionItem {
  key: string;
  value: unknown;
  quote: string;
}

export type DropReason = "quoteNotFound" | "invalidValue" | "unknownKey";

export function createState(purpose: Purpose, input: string): AgentState {
  return {
    purpose,
    texts: [input],
    conditions: {},
    unknown: [],
    questions: [],
    counts: { questions: 0, calls: 0, blocked: {}, droppedConditions: 0, changedClassifications: 0, codeChosenQuestions: 0 },
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
    status: "running",
  };
}

export const regionIndex = buildRegionIndex(
  Object.keys(policyList.regions),
  Object.entries(policyList.regions as Record<string, string[]>).flatMap(([sido, sigungus]) => sigungus.map((name) => `${sido} ${name}`)),
);

// Answers with a fixed set of values, and their chip labels.
const CHOICE_LABELS: Record<string, Record<string, string>> = {
  schoolRegion: { sejong: "세종에 있는 학교", other: "다른 지역 학교", none: "다니는 학교 없음" },
  studentStatus: {
    highSchool: "고등학생(졸업예정 포함)", enrolled: "대학 재학", onLeave: "대학 휴학", expectedGraduate: "대학 졸업예정",
    graduated: "졸업(중퇴 포함)",
    remoteUniversity: "방송통신대·사이버대 재학", none: "학생 아님",
  },
  jobStatus: { unemployed: "일하지 않음", under30Hours: "주 30시간 미만 일함", over30Hours: "주 30시간 이상 일함", selfEmployed: "사업자·프리랜서" },
  businessPeriod: { under1Year: "1년 미만", atLeast1Year: "1년 이상" },
  timeSinceGraduation: { within2Years: "2년 이내", over2Years: "2년 넘음" },
  maritalStatus: { single: "결혼하지 않음", married: "결혼함" },
  rentType: { jeonse: "전세", semiJeonse: "반전세", monthly: "월세", dormitory: "기숙사", none: "빌린 집 없음" },
};
const YES_NO_KEYS = [
  "jobSeekerRegistered", "sejongCompanyInterview", "largeCompanyRegularJob", "businessRegistered", "homeless.self",
  "homeless.household", "separateFromParents", "householdHead", "registeredAtResidence", "depositInsured",
];
const AMOUNT_TYPES = ["personalIncome", "assets", "carValue", "deposit", "monthlyRent", "annualSales"];
const SCOPES: Record<string, string[]> = {
  personalIncome: ["self", "couple"],
  assets: ["self", "couple", "household", "withParents"],
  carValue: ["self", "household", "withParents"],
  householdIncome: ["own", "self", "withParents", "healthInsurance"],
};
export const BENEFITS = [
  "publicRental", "youthRentSupport", "housingFundLoan", "jeonseLoan", "mortgage", "studentLoan",
  "unemploymentBenefit", "jobSupportWithin6Months", "jobSeekingAllowance", "otherTrainingSupport", "kosafMeritScholarship",
];
export const SENSITIVE = [
  "careLeaver", "youthFacility", "northKoreanDefector", "humidifierVictim", "basicLivelihood", "singleParentFamily", "nearPoor",
  "disability",
];

const isRange = (value: unknown): value is IncomeRange => {
  const range = value as IncomeRange;
  return typeof range === "object" && range !== null && Number.isInteger(range.over) && range.over >= -1 &&
    (range.upTo === null || (Number.isInteger(range.upTo) && range.upTo > range.over));
};
const isDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

// Turns a value as Claude or a chip gives it into the stored form. Null means not allowed.
export function normalize(key: string, value: unknown, today: string): { key: string; value: unknown } | null {
  const [type = "", scope] = key.split(".");
  if (key === "age") return Number.isInteger(value) && (value as number) >= 10 && (value as number) <= 80
    ? { key: "birth", value: birthRangeFromAge(value as number, today) } : null;
  if (key === "birthDate") return isDate(value) && value <= today ? { key: "birth", value: { earliest: value, latest: value } } : null;
  if (key === "birth") {
    const range = value as BirthRange;
    return isDate(range?.earliest) && isDate(range?.latest) && range.earliest <= range.latest ? { key, value } : null;
  }
  if (key === "militaryMonths") return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 120 ? { key, value } : null;
  if (key === "registeredRegion" || key === "livingRegion") {
    if (typeof value === "string") {
      const place = resolvePlace(value, regionIndex);
      return place ? { key, value: place } : null;
    }
    const place = value as Place;
    return place && regionIndex.sidos.includes(place.sido) ? { key, value: { sido: place.sido, sigungu: place.sigungu ?? null } } : null;
  }
  const labels = CHOICE_LABELS[key];
  if (labels) return typeof value === "string" && value in labels ? { key, value } : null;
  if (YES_NO_KEYS.includes(key)) return typeof value === "boolean" ? { key, value } : null;
  if (key === "inactivePeriod") {
    const period = value as { from: number; to: number | null };
    return Number.isInteger(period?.from) && (period.to === null || (Number.isInteger(period.to) && period.to >= period.from))
      ? { key, value: { from: period.from, to: period.to } } : null;
  }
  if (key === "schoolYear") {
    const year = value as { school: string; length: number; year: number };
    return ["university", "college", "highSchool"].includes(year?.school) && Number.isInteger(year.length) &&
      Number.isInteger(year.year) && year.year >= 1 && year.year <= year.length ? { key, value: year } : null;
  }
  if (type === "householdIncome" && scope && SCOPES[type]?.includes(scope)) {
    const income = value as { size: number; monthly: IncomeRange };
    return Number.isInteger(income?.size) && income.size >= 1 && income.size <= 7 && isRange(income.monthly) ? { key, value: income } : null;
  }
  if (AMOUNT_TYPES.includes(type) && (scope === undefined ? !SCOPES[type] : SCOPES[type]?.includes(scope))) {
    return isRange(value) ? { key, value: { over: value.over, upTo: value.upTo } } : null;
  }
  if (key === "receivingBenefit" || key === "sensitiveStatus") {
    const allowed = key === "receivingBenefit" ? BENEFITS : SENSITIVE;
    // From free text Claude lists what the person said they have. Chips give the full record.
    const record = Array.isArray(value) ? Object.fromEntries(value.map((name) => [name, true])) : value;
    if (typeof record !== "object" || record === null) return null;
    const entries = Object.entries(record as Record<string, unknown>);
    return entries.length > 0 && entries.every(([name, has]) => allowed.includes(name) && typeof has === "boolean")
      ? { key, value: record } : null;
  }
  return null;
}

const KNOWN_KEYS = new Set([
  "age", "birth", "birthDate", "militaryMonths", "registeredRegion", "livingRegion", "inactivePeriod", "schoolYear",
  "receivingBenefit", "sensitiveStatus", ...Object.keys(CHOICE_LABELS), ...YES_NO_KEYS,
  ...Object.entries(SCOPES).flatMap(([type, scopes]) => scopes.map((scope) => `${type}.${scope}`)),
  ...AMOUNT_TYPES.filter((type) => !SCOPES[type]),
]);

const squash = (text: string) => text.replace(/\s+/g, "");

export function recordConditions(state: AgentState, items: ConditionItem[], today: string) {
  const written = state.texts.map(squash);
  const recorded: ConditionItem[] = [];
  const dropped: { key: string; reason: DropReason }[] = [];
  for (const item of items) {
    const quote = typeof item.quote === "string" ? squash(item.quote) : "";
    const reason: DropReason | null = !KNOWN_KEYS.has(item.key) ? "unknownKey"
      : !quote || !written.some((text) => text.includes(quote)) ? "quoteNotFound" : null;
    const normalized = reason ? null : normalize(item.key, item.value, today);
    if (!normalized) {
      dropped.push({ key: item.key, reason: reason ?? "invalidValue" });
      continue;
    }
    const merged = mergeRecords(state.conditions[normalized.key]?.value, normalized.value, normalized.key);
    state.conditions[normalized.key] = { value: merged, quote: item.quote, source: "input" };
    state.unknown = state.unknown.filter((key) => key !== normalized.key);
    recorded.push(item);
  }
  state.counts.droppedConditions += dropped.length;
  return { recorded, dropped };
}

// Benefits and groups mentioned at different times add up.
function mergeRecords(previous: unknown, next: unknown, key: string) {
  if (key !== "receivingBenefit" && key !== "sensitiveStatus") return next;
  return { ...(previous as object), ...(next as object) };
}

const MAX_TEXT = 1000;
const MAX_TEXTS = 10;
const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0;
const isShort = (value: unknown, max = MAX_TEXT) => typeof value === "string" && value.length <= max;

export type StateCheck = { ok: true; state: AgentState } | { ok: false; reason: "badShape" | "invalidCondition" | "overLimit" };

// The browser keeps the state between steps, so the server checks every field it gets back.
export function validateState(raw: unknown, today: string): StateCheck {
  const bad = { ok: false, reason: "badShape" } as const;
  if (typeof raw !== "object" || raw === null) return bad;
  const state = raw as AgentState;
  if (state.purpose !== "housing" && state.purpose !== "job") return bad;
  if (!Array.isArray(state.texts) || state.texts.length === 0 || state.texts.length > MAX_TEXTS || !state.texts.every((text) => isShort(text))) return bad;
  if (!Array.isArray(state.unknown) || !state.unknown.every((key) => KNOWN_KEYS.has(key))) return bad;
  if (!Array.isArray(state.questions) || state.questions.length > LIMITS.questions) return bad;
  if (!state.questions.every((question) => KNOWN_KEYS.has(question?.key) && isShort(question.text) && isShort(question.reason) &&
    (question.answer === null || isShort(question.answer)))) return bad;
  const { counts, usage } = state;
  if (typeof counts !== "object" || counts === null || typeof usage !== "object" || usage === null) return bad;
  const numbers = [counts.questions, counts.calls, counts.droppedConditions, counts.changedClassifications, counts.codeChosenQuestions];
  if (!numbers.every(isCount) || typeof counts.blocked !== "object" || counts.blocked === null || !Object.values(counts.blocked).every(isCount)) return bad;
  if (![usage.inputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens].every(isCount) || !(usage.costUsd >= 0)) return bad;
  if (!["running", "waiting", "done", "failed"].includes(state.status)) return bad;
  if (counts.questions > LIMITS.questions || counts.calls > LIMITS.calls) return { ok: false, reason: "overLimit" };
  if (typeof state.conditions !== "object" || state.conditions === null) return bad;
  for (const [key, entry] of Object.entries(state.conditions)) {
    const normalized = KNOWN_KEYS.has(key) && entry && isShort(entry.quote) && (entry.source === "input" || entry.source === "answer")
      ? normalize(key, entry.value, today) : null;
    if (!normalized || normalized.key !== key) return { ok: false, reason: "invalidCondition" };
  }
  return { ok: true, state };
}

export function recordAnswer(state: AgentState, key: string, value: unknown, label: string, today = "9999-12-31") {
  const normalized = normalize(key, value, today);
  if (!normalized) throw new Error(`Invalid answer for ${key}`);
  state.conditions[normalized.key] = { value: mergeRecords(state.conditions[normalized.key]?.value, normalized.value, normalized.key), quote: label, source: "answer" };
}

export function markUnknown(state: AgentState, key: string) {
  if (!state.unknown.includes(key)) state.unknown.push(key);
}

export function toProfile(state: AgentState): Profile {
  const profile = Object.fromEntries(Object.entries(state.conditions).map(([key, { value }]) => [key, value])) as Record<string, unknown>;
  // Registered in another 시·도 than the home: not registered at the home, unless the person said otherwise.
  const registered = profile["registeredRegion"] as Place | undefined;
  const living = profile["livingRegion"] as Place | undefined;
  if (profile["registeredAtResidence"] === undefined && registered && living && registered.sido !== living.sido) {
    profile["registeredAtResidence"] = false;
  }
  return profile as Profile;
}

export interface Chip {
  value: unknown;
  label: string;
}

const won = (amount: number) => {
  const man = Math.round(amount / 10_000);
  const eok = Math.floor(man / 10_000);
  const rest = man % 10_000;
  return `${eok ? `${eok}억${rest ? " " : ""}` : ""}${rest ? `${rest.toLocaleString("en-US")}만` : ""} 원`;
};
export const rangeLabel = ({ over, upTo }: IncomeRange) =>
  over === -1 ? "없음" : upTo === null ? `${won(over)} 초과` : over <= 0 ? `${won(upTo)} 이하` : `${won(over)} 초과 ${won(upTo)} 이하`;

const BENEFIT_LABELS: Record<string, string> = {
  publicRental: "공공임대주택에 살고 있음", youthRentSupport: "다른 월세 지원을 받고 있음", housingFundLoan: "주택도시기금 대출을 받고 있음",
  jeonseLoan: "전세자금대출을 받고 있음", mortgage: "주택담보대출을 받고 있음", studentLoan: "학자금대출이 있음",
  unemploymentBenefit: "실업급여를 받고 있음", jobSupportWithin6Months: "최근 6개월 안에 다른 취업지원사업에 참여함",
  jobSeekingAllowance: "다른 구직활동 수당을 받고 있음", otherTrainingSupport: "다른 기관 지원으로 훈련 중",
  kosafMeritScholarship: "한국장학재단의 다른 장학금을 받고 있음",
};

// Chips for a question. Values that depend on the remaining policies come from rank_questions.
export function answerChoices(key: string, values: readonly unknown[]): Chip[] {
  const [type = ""] = key.split(".");
  const labels = CHOICE_LABELS[key];
  if (labels) return Object.entries(labels).map(([value, label]) => ({ value, label }));
  const yesNo = YES_NO_QUESTIONS[key];
  if (yesNo) {
    const chips = [{ value: true, label: yesNo[1] }, { value: false, label: yesNo[2] }];
    // "예" first, whichever value it stores.
    return chips.sort((a, b) => Number(b.label.startsWith("예")) - Number(a.label.startsWith("예")));
  }
  if (AMOUNT_TYPES.includes(type)) return values.map((value) => ({ value, label: rangeLabel(value as IncomeRange) }));
  if (type === "householdIncome") {
    return values.map((value) => {
      const { size, monthly } = value as { size: number; monthly: IncomeRange };
      return { value, label: `${size === 7 ? "7명 이상" : `${size}명`}, 월 ${rangeLabel(monthly)}` };
    });
  }
  if (key === "receivingBenefit") {
    return values.map((value) => {
      const on = Object.entries(value as Record<string, boolean>).filter(([, has]) => has).map(([name]) => BENEFIT_LABELS[name] ?? name);
      return { value, label: on.length ? on.join(", ") : "해당 없음" };
    });
  }
  if (key === "militaryMonths") return values.map((value) => ({ value, label: value ? `${value}개월` : "복무하지 않음" }));
  if (key === "inactivePeriod") {
    return values.map((value) => {
      const { from, to } = value as { from: number; to: number | null };
      return { value, label: to === null ? `${from}개월 이상` : `${to + 1}개월 미만` };
    });
  }
  if (key === "schoolYear") {
    return values.map((value) => {
      const { school, length, year } = value as { school: string; length: number; year: number };
      return { value, label: `${{ university: `${length}년제 대학`, college: `전문대(${length}년제)`, highSchool: "고등학교" }[school]} ${year}학년` };
    });
  }
  if (key === "registeredRegion" || key === "livingRegion") return [];
  // Age and birthday are typed, not chosen.
  return [];
}

// Names of the conditions, for Claude and for the screen.
export const KEY_LABELS: Record<string, string> = {
  birth: "나이", birthDate: "정확한 생년월일", militaryMonths: "군 복무 기간", registeredRegion: "주민등록 주소지",
  livingRegion: "실제 사는 곳", schoolRegion: "다니는 학교가 있는 곳", studentStatus: "학생 상태", schoolYear: "학년",
  timeSinceGraduation: "졸업(중퇴) 후 지난 기간", jobStatus: "일하는 상태", jobSeekerRegistered: "고용24 구직 등록",
  inactivePeriod: "일·학교·직업훈련을 모두 쉰 기간", sejongCompanyInterview: "세종 중소기업 면접 예정",
  largeCompanyRegularJob: "대규모기업 정규직", businessRegistered: "사업자등록", businessPeriod: "사업한 기간",
  annualSales: "최근 1년 매출", maritalStatus: "결혼 여부", "homeless.self": "본인 집 소유", "homeless.household": "세대원 모두의 집 소유",
  separateFromParents: "부모와 따로 사는지", householdHead: "세대주인지", rentType: "지금 사는 집의 계약 종류", deposit: "보증금",
  monthlyRent: "월세", registeredAtResidence: "지금 사는 집에 전입신고", depositInsured: "전세보증보험 가입",
  "personalIncome.self": "본인 1년 소득", "personalIncome.couple": "부부 합산 1년 소득",
  "householdIncome.own": "본인 가구의 가구원 수와 월 소득", "householdIncome.self": "본인 가구의 가구원 수와 월 소득",
  "householdIncome.withParents": "부모님 포함 가구원 수와 월 소득",
  "householdIncome.healthInsurance": "건강보험 기준 가구(부모님 피부양자면 부모님 포함) 가구원 수와 월 소득",
  "assets.self": "본인 총자산", "assets.couple": "부부 총자산", "assets.household": "세대 총자산", "assets.withParents": "부모님 포함 가구 총자산",
  "carValue.self": "본인 자동차 가액", "carValue.household": "세대 자동차 가액", "carValue.withParents": "부모님 포함 가구 자동차 가액",
  receivingBenefit: "지금 받고 있는 지원", sensitiveStatus: "해당하는 대상",
};

export const DEFAULT_QUESTIONS: Record<string, string> = {
  birth: "만 나이가 어떻게 되세요?",
  birthDate: "생년월일을 알려 주세요.",
  militaryMonths: "군 복무를 했다면 몇 개월 했나요?",
  registeredRegion: "주민등록 주소지는 어디인가요?",
  livingRegion: "지금 실제로 사는 곳은 어디인가요?",
  schoolRegion: "다니는 학교는 어느 지역에 있나요?",
  studentStatus: "지금 학생인가요? 해당하는 상태를 골라 주세요.",
  schoolYear: "몇 학년인가요?",
  timeSinceGraduation: "졸업(또는 중퇴)한 지 얼마나 지났나요?",
  jobStatus: "지금 일하고 있나요? 해당하는 상태를 골라 주세요.",
  inactivePeriod: "일, 학교, 직업훈련을 모두 쉰 지 얼마나 됐나요?",
  businessPeriod: "사업을 한 지 얼마나 됐나요?",
  annualSales: "최근 1년 매출은 대략 어느 정도인가요?",
  maritalStatus: "결혼하셨나요?",
  rentType: "지금 사는 집은 어떤 계약인가요?",
  deposit: "보증금은 대략 얼마인가요?",
  monthlyRent: "월세는 대략 얼마인가요?",
  "personalIncome.self": "본인의 1년 소득은 대략 어느 정도인가요?",
  "personalIncome.couple": "부부가 함께 번 1년 소득은 대략 어느 정도인가요?",
  "householdIncome.own": "본인 가구는 몇 명이고, 한 달 소득은 대략 어느 정도인가요?",
  "householdIncome.self": "본인 가구는 몇 명이고, 한 달 소득은 대략 어느 정도인가요?",
  "householdIncome.withParents": "부모님을 포함한 가구는 몇 명이고, 한 달 소득은 대략 어느 정도인가요?",
  "householdIncome.healthInsurance":
    "건강보험 기준 가구(부모님 피부양자면 부모님 포함)는 몇 명이고, 한 달 소득은 대략 어느 정도인가요?",
  "assets.self": "본인 이름으로 된 자산은 모두 합쳐 대략 어느 정도인가요?",
  "assets.couple": "부부의 자산은 모두 합쳐 대략 어느 정도인가요?",
  "assets.household": "세대의 자산은 모두 합쳐 대략 어느 정도인가요?",
  "assets.withParents": "부모님을 포함한 가구의 자산은 모두 합쳐 대략 어느 정도인가요?",
  "carValue.self": "본인 이름으로 된 자동차가 있다면 차값은 대략 얼마인가요?",
  "carValue.household": "세대에 자동차가 있다면 차값은 대략 얼마인가요?",
  "carValue.withParents": "부모님을 포함한 가구에 자동차가 있다면 차값은 대략 얼마인가요?",
  receivingBenefit: "지금 받고 있는 주거·취업 지원이 있나요?",
  sensitiveStatus: "아래 중 해당하는 것이 있으면 골라 주세요.",
};

// Yes or no questions: the code fixes the wording and each chip states the fact, because a stored true means
// the fact in the question. Claude once asked "집을 가지고 계신가요?" for "homeless", so "아니요" was stored backwards.
// true: [question, chip that stores true, chip that stores false]
const YES_NO_QUESTIONS: Record<string, [question: string, whenTrue: string, whenFalse: string]> = {
  "homeless.self": ["본인 명의로 된 집이 있나요?", "아니요, 본인 명의 집이 없어요", "예, 본인 명의 집이 있어요"],
  "homeless.household": [
    "주민등록상 세대원(본인 포함) 중 집이 있는 사람이 있나요?", "아니요, 세대원 모두 집이 없어요", "예, 세대원 중 집이 있는 사람이 있어요",
  ],
  registeredAtResidence: ["지금 사는 집에 전입신고를 했나요?", "예, 전입신고를 했어요", "아니요, 전입신고를 하지 않았어요"],
  depositInsured: [
    "전세보증금 반환보증(보증보험)에 가입했나요?", "예, 보증보험에 가입했어요", "아니요, 보증보험에 가입하지 않았어요",
  ],
  separateFromParents: ["부모님과 따로 살고 있나요?", "예, 부모님과 따로 살아요", "아니요, 부모님과 함께 살아요"],
  householdHead: ["주민등록상 세대주인가요?", "예, 세대주예요", "아니요, 세대주가 아니에요"],
  jobSeekerRegistered: ["고용24(워크넷)에 구직 등록을 했나요?", "예, 구직 등록을 했어요", "아니요, 구직 등록을 하지 않았어요"],
  sejongCompanyInterview: ["세종에 있는 중소기업 면접이 잡혀 있나요?", "예, 세종 중소기업 면접이 잡혀 있어요", "아니요, 세종 중소기업 면접이 없어요"],
  largeCompanyRegularJob: ["지금 대규모기업(대기업)에 정규직으로 다니고 있나요?", "예, 대기업 정규직이에요", "아니요, 대기업 정규직이 아니에요"],
  businessRegistered: ["사업자등록을 했나요?", "예, 사업자등록을 했어요", "아니요, 사업자등록을 하지 않았어요"],
};

// The wording the code shows instead of Claude's, or null when Claude's wording is used.
export function fixedQuestion(key: string): string | null {
  return YES_NO_QUESTIONS[key]?.[0] ?? null;
}

export function defaultQuestion(key: string): string {
  const fixed = fixedQuestion(key);
  if (fixed) return fixed;
  return DEFAULT_QUESTIONS[key] ?? `${KEY_LABELS[key] ?? key}에 대해 알려 주세요.`;
}

export type InputKind = "chips" | "age" | "date" | "region" | "months" | "multi";

export function inputKind(key: string): InputKind {
  if (key === "birth") return "age";
  if (key === "birthDate") return "date";
  if (key === "registeredRegion" || key === "livingRegion") return "region";
  if (key === "militaryMonths") return "months";
  if (key === "receivingBenefit") return "multi";
  return "chips";
}

// What the screen lists as known, and what "신청서에 쓸 내용 복사" copies: text reads like a reason sentence.
// `today` turns birthday ranges into ages for the screen.
export function knownConditions(state: AgentState, today?: string) {
  const profile = toProfile(state) as Record<string, unknown>;
  return Object.entries(state.conditions).map(([key, { value, quote, source }]) => ({
    key, label: KEY_LABELS[key] ?? key, value: describeValue(key, value, today), text: describeAnswer(key, profile, today), quote, source,
  }));
}

// Why a condition is not met, in the person's own terms: "세대원 중 집이 있는 사람이 있어요",
// or "지금 사는 집의 계약 종류: 전세". No particle after a label, because the label's last sound varies.
export function describeAnswer(key: string, profile: Record<string, unknown>, today?: string): string {
  let shown = key;
  // Owning a home yourself also fails "every household member is homeless", so say which answer did it.
  if (key.startsWith("homeless.")) {
    shown = profile["homeless.household"] === false ? "homeless.household" : profile["homeless.self"] === false ? "homeless.self" : key;
  }
  const value = profile[shown];
  const yesNo = YES_NO_QUESTIONS[shown];
  if (yesNo && typeof value === "boolean") return (value ? yesNo[1] : yesNo[2]).replace(/^(예|아니요), /, "");
  const label = KEY_LABELS[shown] ?? shown;
  // Decided by another answer (for example a couple's income when the person is single).
  if (value === undefined) return `${label} 조건에 맞지 않아요`;
  const described = describeValue(shown, value, today);
  return shown === "birth" && !today && !described.endsWith("출생") ? `${label}: ${described} 출생` : `${label}: ${described}`;
}

export function describeValue(key: string, value: unknown, today?: string): string {
  if (key === "birth") {
    const { earliest, latest } = value as BirthRange;
    if (today) {
      const youngest = ageOn(latest, today);
      const oldest = ageOn(earliest, today);
      return youngest === oldest ? `만 ${youngest}세` : `만 ${youngest}~${oldest}세`;
    }
    return earliest === latest ? earliest : `${earliest}~${latest} 사이 출생`;
  }
  if (key === "registeredRegion" || key === "livingRegion") {
    const { sido, sigungu } = value as Place;
    return sigungu ? `${sido} ${sigungu}` : sido;
  }
  if (key === "sensitiveStatus") return Object.keys(value as object).filter((name) => (value as Record<string, boolean>)[name]).join(", ");
  const chip = answerChoices(key, [value]).find((candidate) => JSON.stringify(candidate.value) === JSON.stringify(value));
  return chip?.label ?? JSON.stringify(value);
}
