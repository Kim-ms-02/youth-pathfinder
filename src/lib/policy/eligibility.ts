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
