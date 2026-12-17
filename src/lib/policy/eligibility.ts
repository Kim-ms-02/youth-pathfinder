export type Verdict = "met" | "unmet" | "unknown";

// An income bracket in won: more than `over`, up to and including `upTo` (null means no upper end).
export interface IncomeRange {
  over: number;
  upTo: number | null;
}

export type IncomeLimit = ({ max: number } | { min: number }) & { deductionPercent?: number };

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
