import { birthRangeFromAge } from "./age.ts";
import {
  amountLimits,
  judgePolicy,
  listConditions,
  profileKey,
  type Condition,
  type IncomeRange,
  type JudgeContext,
  type Policy,
  type Profile,
} from "./eligibility.ts";

export interface QuestionOutcome {
  value: unknown;
  /** Policies that are not ruled out after this answer. */
  remaining: number;
}

export interface QuestionRank {
  key: string;
  /** Policies whose status at least one answer would change. */
  changes: number;
  outcomes: QuestionOutcome[];
}

const CHOICES: Record<string, readonly unknown[]> = {
  registeredRegion: [{ sido: "세종특별자치시", sigungu: null }, { sido: "서울특별시", sigungu: null }],
  livingRegion: [{ sido: "세종특별자치시", sigungu: null }, { sido: "서울특별시", sigungu: null }],
  schoolRegion: ["sejong", "other", "none"],
  studentStatus: ["highSchool", "enrolled", "onLeave", "expectedGraduate", "graduated", "remoteUniversity", "none"],
  jobStatus: ["unemployed", "under30Hours", "over30Hours", "selfEmployed"],
  businessPeriod: ["under1Year", "atLeast1Year"],
  timeSinceGraduation: ["within2Years", "over2Years"],
  maritalStatus: ["single", "married"],
  rentType: ["jeonse", "semiJeonse", "monthly", "dormitory", "none"],
  inactivePeriod: [{ from: 0, to: 5 }, { from: 6, to: null }],
  militaryMonths: [0, 18, 24, 36, 60],
  schoolYear: [
    ...[1, 2, 3, 4].map((year) => ({ school: "university", length: 4, year })),
    ...[1, 2].map((year) => ({ school: "college", length: 2, year })),
    { school: "highSchool", length: 3, year: 3 },
  ],
};
const YES_NO = [true, false];
const YES_NO_TYPES = [
  "jobSeekerRegistered", "sejongCompanyInterview", "largeCompanyRegularJob", "businessRegistered", "homeless",
  "separateFromParents", "householdHead", "registeredAtResidence", "depositInsured",
];
// Zero has its own bracket: some policies need an income, others no car.
const ZERO_TYPES = ["personalIncome", "carValue"];
const AGES = Array.from({ length: 63 }, (_, index) => index + 13);
const HOUSEHOLD_SIZES = [1, 2, 3, 4, 5, 6, 7];

export function pickCandidates<T extends Policy>(policies: T[], purpose: "housing" | "job"): T[] {
  return policies.filter(({ purposes }) => purposes?.includes(purpose));
}

export function countRemaining(policies: Policy[], profile: Profile, context: JudgeContext): number {
  return policies.filter((policy) => judgePolicy(policy, profile, context).status !== "notEligible").length;
}

// `skip`: questions the person could not answer.
export function rankQuestions(
  policies: Policy[],
  profile: Profile,
  context: JudgeContext,
  skip: readonly string[] = [],
): QuestionRank[] {
  const before = policies.map((policy) => judgePolicy(policy, profile, context));
  const remaining = policies.filter((_, index) => before[index]?.status !== "notEligible");
  const keys = new Set(before.flatMap(({ unknown }) => unknown.flatMap((condition) => questionKey(condition, profile) ?? [])));

  const ranks: QuestionRank[] = [];
  for (const key of keys) {
    // An answered range can still cross a limit. Benefits are asked again because people may mention only some.
    const isAnswered = profile[key] !== undefined && key !== "receivingBenefit";
    if (isAnswered || skip.includes(key)) continue;
    const changed = new Set<string>();
    const outcomes = listAnswers(key, remaining, profile, context).map((value) => {
      const after = policies.map((policy) => judgePolicy(policy, withAnswer(profile, key, value), context));
      after.forEach(({ id, status }, index) => {
        if (status !== before[index]?.status) changed.add(id);
      });
      return { value, remaining: after.filter(({ status }) => status !== "notEligible").length };
    });
    if (changed.size > 0) ranks.push({ key, changes: changed.size, outcomes });
  }
  return ranks.sort((a, b) => b.changes - a.changes);
}

// The exact birthday is a separate question from the age but fills the same field.
export function withAnswer(profile: Profile, key: string, value: unknown): Profile {
  return { ...profile, [key === "birthDate" ? "birth" : key]: value };
}

// What to ask next to settle a condition. Null when the agent must not ask first.
function questionKey(condition: Condition, profile: Profile): string | null {
  const { type, scope } = condition;
  if (type === "sensitiveStatus") return null;
  if (type === "age") {
    if (!profile.birth) return "birth";
    if (condition["military"] && profile.militaryMonths === undefined) return "militaryMonths";
    return profile.birth.earliest === profile.birth.latest ? null : "birthDate";
  }
  if (scope === "couple" && profile["maritalStatus"] !== "married") {
    return profile["maritalStatus"] === "single" ? `${type}.self` : "maritalStatus";
  }
  if ((type === "schoolYear" || type === "timeSinceGraduation") && profile["studentStatus"] === undefined) return "studentStatus";
  return profileKey(condition);
}

function listAnswers(key: string, policies: Policy[], profile: Profile, context: JudgeContext): unknown[] {
  const [type = ""] = key.split(".");
  if (key === "birth") return AGES.map((age) => birthRangeFromAge(age, context.today));
  if (key === "birthDate") {
    return [profile.birth?.earliest, profile.birth?.latest].map((date) => ({ earliest: date, latest: date }));
  }
  if (YES_NO_TYPES.includes(type)) return YES_NO;
  const choices = CHOICES[type];
  if (choices) return [...choices];

  const conditions = policies.flatMap(({ rule }) => listConditions(rule));
  if (type === "receivingBenefit") {
    const benefits = [...new Set(conditions.filter((condition) => condition.type === type).flatMap(({ noneOf }) => noneOf ?? []))];
    const none = { ...Object.fromEntries(benefits.map((benefit) => [benefit, false])), ...profile.receivingBenefit };
    return [none, ...benefits.filter((benefit) => !none[benefit]).map((benefit) => ({ ...none, [benefit]: true }))];
  }
  const sameAnswer = conditions.filter(
    (condition) =>
      profileKey(condition) === key ||
      (condition.type === type && condition["scope"] === "couple" && key.endsWith(".self") && profile["maritalStatus"] === "single"),
  );
  if (type !== "householdIncome") return listRanges(sameAnswer, context, undefined, ZERO_TYPES.includes(type));
  return HOUSEHOLD_SIZES.flatMap((size) => listRanges(sameAnswer, context, size).map((monthly) => ({ size, monthly })));
}

// Splits amounts at the limits of the remaining policies, so that an answer settles as many as possible.
function listRanges(conditions: Condition[], context: JudgeContext, size?: number, hasZero = false): IncomeRange[] {
  const bounds = new Set<number>(hasZero ? [0] : []);
  for (const limit of conditions.flatMap((condition) => amountLimits(condition, context, size) ?? [])) {
    const amount = "max" in limit ? limit.max : limit.min;
    bounds.add(amount);
    // Above this the deduction no longer matters.
    if (limit.deductionPercent) bounds.add(Math.ceil((amount * 100) / (100 - limit.deductionPercent)));
  }
  const sorted = [...bounds].sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  const starts = [hasZero ? -1 : 0, ...sorted];
  return starts.map((over, index) => ({ over, upTo: sorted[index] ?? null }));
}
