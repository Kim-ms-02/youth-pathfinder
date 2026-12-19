import { judgeAge, type AgeCondition, type AgePerson } from "./age.ts";
import type { Place } from "./policyList.ts";

export type Verdict = "met" | "unmet" | "unknown";

// An income bracket in won: more than `over`, up to and including `upTo` (null means no upper end).
export interface IncomeRange {
  over: number;
  upTo: number | null;
}

// An unsure limit is one the notice may or may not grant, so passing only under it leaves the answer unknown.
export type IncomeLimit = ({ max: number } | { min: number }) & { deductionPercent?: number; unsure?: boolean };

// Agencies deduct part of earned income before comparing, but users answer with pre-tax income.
// Not every income is deductible, so the real figure lies between the deducted and the pre-tax amount.
export function compareIncome(range: IncomeRange, limit: IncomeLimit): Verdict {
  const keptPercent = 100 - (limit.deductionPercent ?? 0);
  const overAfterDeduction = (amount: number) => range.over * keptPercent >= amount * 100;
  if ("max" in limit) {
    if (range.upTo !== null && range.upTo <= limit.max) return "met";
    return overAfterDeduction(limit.max) ? "unmet" : "unknown";
  }
  if (overAfterDeduction(limit.min)) return "met";
  return range.upTo !== null && range.upTo <= limit.min ? "unmet" : "unknown";
}

export interface Condition {
  type: string;
  oneOf?: readonly string[];
  noneOf?: readonly string[];
  value?: string | boolean;
  max?: number | null;
  maxExclusive?: number;
  /** The notice does not say clearly who this covers, so fitting it is never enough for "met". */
  unclear?: boolean;
  [detail: string]: unknown;
}

export type Rule = { all: Rule[] } | { any: Rule[] } | Condition;

// Whole months, from `from` to `to` (null means no upper end).
export interface MonthRange {
  from: number;
  to: number | null;
}

export type Answers = Record<string, string | boolean | readonly string[] | IncomeRange | MonthRange | undefined>;

export const isGroup = (rule: Rule): rule is { all: Rule[] } | { any: Rule[] } => "all" in rule || "any" in rule;
const isAll = (rule: Rule): rule is { all: Rule[] } => "all" in rule;
const isAny = (rule: Rule): rule is { any: Rule[] } => "any" in rule;

export function judgeRule(rule: Rule, judge: (condition: Condition) => Verdict): Verdict {
  if (isAll(rule) || isAny(rule)) {
    const verdicts = (isAll(rule) ? rule.all : rule.any).map((child) => judgeRule(child, judge));
    const deciding = isAll(rule) ? "unmet" : "met";
    if (verdicts.includes(deciding)) return deciding;
    if (verdicts.includes("unknown")) return "unknown";
    return isAll(rule) ? "met" : "unmet";
  }
  const verdict = judge(rule);
  return rule.unclear && verdict === "met" ? "unknown" : verdict;
}

const AMOUNT_TYPES = ["personalIncome", "annualSales"];

// Judges choices, yes or no answers, lists and plain amounts. Other conditions need their own code.
export function judgeAnswer(condition: Condition, answers: Answers): Verdict {
  const { type, oneOf, noneOf, value, max, maxExclusive } = condition;
  const answer = answers[type];
  if (AMOUNT_TYPES.includes(type)) {
    const limit = maxExclusive === undefined ? max : maxExclusive - 1;
    if (typeof limit !== "number") throw new Error(`${type}: no limit`);
    return answer === undefined ? "unknown" : compareIncome(answer as IncomeRange, { max: limit });
  }
  if (type === "inactivePeriod") return judgeMonths(condition, answer as MonthRange | undefined);
  if (!oneOf && !noneOf && value === undefined) throw new Error(`Cannot judge ${type}`);
  if (answer === undefined) return "unknown";
  const chosen = Array.isArray(answer) ? (answer as string[]) : [answer];
  if (noneOf) return chosen.some((item) => noneOf.includes(String(item))) ? "unmet" : "met";
  if (oneOf) return chosen.some((item) => oneOf.includes(String(item))) ? "met" : "unmet";
  return answer === value ? "met" : "unmet";
}

function judgeMonths({ minMonths, underMonths }: Condition, answer: MonthRange | undefined): Verdict {
  const limit = minMonths ?? underMonths;
  if (typeof limit !== "number") throw new Error("inactivePeriod: no limit");
  if (!answer) return "unknown";
  const isLong = answer.from >= limit ? "met" : answer.to !== null && answer.to < limit ? "unmet" : "unknown";
  if (minMonths !== undefined || isLong === "unknown") return isLong;
  return isLong === "met" ? "unmet" : "met";
}

export interface HouseholdIncome {
  /** 7 means seven or more. */
  size: number;
  monthly: IncomeRange;
}

export interface SchoolYear {
  school: "university" | "college" | "highSchool";
  /** Years the course takes. */
  length: number;
  year: number;
}

// What is known about a person. A missing field means nobody has said it yet.
// Incomes of different people are separate fields because policies differ in whose income they count.
// Amounts are in won: personal income and sales per year, household income and rent per month.
export interface Profile extends AgePerson {
  registeredRegion?: Place;
  livingRegion?: Place;
  schoolYear?: SchoolYear;
  receivingBenefit?: Record<string, boolean>;
  sensitiveStatus?: Record<string, boolean>;
  [key: string]: unknown;
}

export interface IncomeStandards {
  [table: string]: { byYear: Record<string, { amounts: Record<string, number> }> };
}

export interface JudgeContext {
  today: string;
  standards: IncomeStandards;
}

export interface Policy {
  id: string;
  purposes?: string[];
  rule: Rule;
}

export type PolicyStatus = "likely" | "check" | "notEligible";

export interface PolicyResult {
  id: string;
  status: PolicyStatus;
  unmet: Condition[];
  unknown: Condition[];
  /** Not eligible, unless the person is in one of these groups. The agent never asks about them. */
  exceptFor?: Condition[];
}

const SEJONG = "세종특별자치시";
const LARGEST_HOUSEHOLD = 7;
const SCOPED_TYPES = ["householdIncome", "personalIncome", "assets", "carValue", "homeless"];
const NOT_GRADUATED = ["enrolled", "onLeave", "expectedGraduate", "highSchool"];

// The profile field that answers a condition.
export function profileKey({ type, scope }: Condition): string {
  if (type === "age") return "birth";
  return SCOPED_TYPES.includes(type) ? `${type}.${String(scope)}` : type;
}

export function listConditions(rule: Rule): Condition[] {
  if (!isGroup(rule)) return [rule];
  return (isAll(rule) ? rule.all : rule.any).flatMap(listConditions);
}

export function judgePolicy(policy: Policy, profile: Profile, context: JudgeContext): PolicyResult {
  const judge = (condition: Condition) => judgeCondition(condition, profile, context);
  const { id, rule } = policy;
  const verdict = judgeRule(rule, judge);
  if (verdict === "met") return { id, status: "likely", unmet: [], unknown: [] };
  if (verdict === "unmet") return { id, status: "notEligible", unmet: findCauses(rule, judge, verdict), unknown: [] };

  const unknown = findCauses(rule, judge, verdict);
  if (!unknown.every(isSensitive)) return { id, status: "check", unmet: [], unknown };
  const outsideGroups = (condition: Condition) => {
    const own = judge(condition);
    return own === "unknown" && isSensitive(condition) ? "unmet" : own;
  };
  const unmet = findCauses(rule, outsideGroups, "unmet").filter((condition) => !isSensitive(condition));
  return { id, status: "notEligible", unmet, unknown: [], exceptFor: unknown };
}

const isSensitive = ({ type }: Condition) => type === "sensitiveStatus";

// Follows only the groups that led to the verdict.
function findCauses(rule: Rule, judge: (condition: Condition) => Verdict, verdict: Verdict): Condition[] {
  if (judgeRule(rule, judge) !== verdict) return [];
  return isGroup(rule) ? (isAll(rule) ? rule.all : rule.any).flatMap((child) => findCauses(child, judge, verdict)) : [rule];
}

export function judgeCondition(condition: Condition, profile: Profile, context: JudgeContext): Verdict {
  const { type } = condition;
  const answer = profile[profileKey(condition)];
  switch (type) {
    case "age":
      return judgeAge(condition as unknown as AgeCondition, profile, context.today);
    case "registeredRegion":
    case "livingRegion":
      if (condition.value !== "sejong") throw new Error(`${type}: only Sejong is supported`);
      return answer === undefined ? "unknown" : (answer as Place).sido === SEJONG ? "met" : "unmet";
    case "householdIncome":
      return judgeHouseholdIncome(condition, answer as HouseholdIncome | undefined, context);
    case "personalIncome":
    case "assets":
    case "carValue":
    case "deposit":
    case "monthlyRent":
    case "annualSales":
      return judgeAmount(condition, profile, context);
    case "homeless":
      return judgeHomeless(condition, profile);
    case "receivingBenefit": {
      const known = (condition.noneOf ?? []).map((benefit) => profile.receivingBenefit?.[benefit]);
      return known.includes(true) ? "unmet" : known.includes(undefined) ? "unknown" : "met";
    }
    case "sensitiveStatus": {
      const known = (condition.oneOf ?? []).map((status) => profile.sensitiveStatus?.[status]);
      return known.includes(true) ? "met" : known.includes(undefined) ? "unknown" : "unmet";
    }
    case "householdHead":
      // "세대주 예정자 포함": not being the head yet does not rule the person out.
      if (condition["orPlanned"] === true && answer === false) return "unknown";
      return judgeAnswer(condition, profile as Answers);
    case "schoolYear":
      return judgeSchoolYear(condition, profile);
    case "timeSinceGraduation":
      if (condition["maxYears"] !== 2) throw new Error("timeSinceGraduation: only two years is supported");
      if (answer !== undefined) return answer === "within2Years" ? "met" : "unmet";
      return NOT_GRADUATED.includes(String(profile["studentStatus"])) ? "unmet" : "unknown";
    default:
      return judgeAnswer(condition, profile as Answers);
  }
}

// Returns null when the amount is not settled, for example when the notice gives no standard year.
export function amountLimits(condition: Condition, { standards }: JudgeContext, size?: number): IncomeLimit[] | null {
  const { type, max, maxExclusive, minExclusive, period } = condition;
  if (type !== "householdIncome") {
    // People answer with yearly income, so monthly limits are compared as twelve months.
    const months = period === "month" ? 12 : 1;
    const limits: IncomeLimit[] = [];
    if (typeof minExclusive === "number") limits.push({ min: minExclusive * months });
    if (typeof maxExclusive === "number") limits.push({ max: maxExclusive * months - 1 });
    if (typeof max === "number") limits.push({ max: max * months });
    if (limits.length === 0) throw new Error(`${type}: no limit`);
    return limits;
  }
  const amount = standards[String(condition["table"])]?.byYear[String(condition["standardYear"])]?.amounts[String(size)];
  if (amount === undefined) return null;
  const { maxPercent, minPercent, maxPercentBySize, unsurePercentBySize, deduction } = condition as unknown as {
    maxPercent?: number; minPercent?: number; maxPercentBySize?: Record<string, number>;
    unsurePercentBySize?: Record<string, number>; deduction?: { percent: number };
  };
  const percentOf = (percent: number) => Math.round((amount * percent) / 100);
  const deducted = deduction ? { deductionPercent: deduction.percent } : {};
  if (minPercent !== undefined) return [{ min: percentOf(minPercent), ...deducted }];
  if (maxPercent === undefined) throw new Error("householdIncome: no limit");
  const limits: IncomeLimit[] = [{ max: percentOf(maxPercentBySize?.[String(size)] ?? maxPercent), ...deducted }];
  const unsure = unsurePercentBySize?.[String(size)];
  if (unsure !== undefined) limits.push({ max: percentOf(unsure), ...deducted, unsure: true });
  return limits;
}

function judgeHouseholdIncome(condition: Condition, answer: HouseholdIncome | undefined, context: JudgeContext): Verdict {
  const limits = answer && amountLimits(condition, context, answer.size);
  const limit = limits?.find(({ unsure }) => !unsure);
  if (!answer || !limit) return "unknown";
  const unsureLimit = limits?.find(({ unsure }) => unsure);
  if (unsureLimit && compareIncome(answer.monthly, limit) !== "met") {
    return compareIncome(answer.monthly, unsureLimit) === "unmet" ? "unmet" : "unknown";
  }
  const verdict = compareIncome(answer.monthly, limit);
  // The limit for eight people is higher than the one for seven.
  if (answer.size >= LARGEST_HOUSEHOLD && verdict === ("max" in limit ? "unmet" : "met")) return "unknown";
  return verdict;
}

function judgeAmount(condition: Condition, profile: Profile, context: JudgeContext): Verdict {
  const { type, scope } = condition;
  const compare = (key: string): Verdict => {
    const range = profile[key] as IncomeRange | undefined;
    if (!range) return "unknown";
    const verdicts = (amountLimits(condition, context) ?? []).map((limit) => compareIncome(range, limit));
    return verdicts.includes("unmet") ? "unmet" : verdicts.includes("unknown") ? "unknown" : "met";
  };
  const self = `${type}.self`;
  if (scope === "couple" && profile["maritalStatus"] === "single") return compare(self);
  const verdict = compare(profileKey(condition));
  // One person's income or car already counts in full. Assets do not, because others may bring debts.
  if (verdict === "unknown" && scope !== "self" && type !== "assets" && compare(self) === "unmet") return "unmet";
  return verdict;
}

function judgeHomeless({ scope }: Condition, profile: Profile): Verdict {
  const self = profile["homeless.self"];
  const household = profile["homeless.household"];
  if (household === true) return "met";
  if (scope === "self") return self === undefined ? "unknown" : self ? "met" : "unmet";
  return household === false || self === false ? "unmet" : "unknown";
}

function judgeSchoolYear(condition: Condition, { studentStatus, schoolYear }: Profile): Verdict {
  if (studentStatus === "graduated" || studentStatus === "none") return "unmet";
  const { minYear, maxYearsLeft, schools } = condition as unknown as {
    minYear?: Record<string, number>; maxYearsLeft?: number; schools?: SchoolYear["school"][];
  };
  const school = studentStatus === "highSchool" ? "highSchool" : schoolYear?.school;
  if (schools && school && !schools.includes(school)) return "unmet";
  if (!schoolYear) return "unknown";
  if (minYear) return schoolYear.year >= (minYear[schoolYear.school] ?? Infinity) ? "met" : "unmet";
  if (maxYearsLeft === undefined) throw new Error("schoolYear: no limit");
  // Between this and one year more is left, depending on how much of this school year has passed.
  const left = schoolYear.length - schoolYear.year;
  return left < maxYearsLeft ? "met" : left > maxYearsLeft ? "unmet" : "unknown";
}
