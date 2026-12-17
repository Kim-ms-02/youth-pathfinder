import { describe, expect, it } from "vitest";
import { compareIncome } from "../src/lib/policy/eligibility";

// 2026 median income, one person, 60%
const LIMIT = 1_538_543;

describe("compareIncome: upper limit", () => {
  it("compares the whole range with the limit when there is no deduction", () => {
    expect(compareIncome({ over: 0, upTo: LIMIT }, { max: LIMIT })).toBe("met");
    expect(compareIncome({ over: LIMIT, upTo: null }, { max: LIMIT })).toBe("unmet");
    expect(compareIncome({ over: 1_000_000, upTo: 2_000_000 }, { max: LIMIT })).toBe("unknown");
  });

  it("stays unknown when pre-tax income is over the limit but fits after the 30% deduction", () => {
    expect(compareIncome({ over: LIMIT, upTo: 2_000_000 }, { max: LIMIT, deductionPercent: 30 })).toBe("unknown");
    expect(compareIncome({ over: 2_000_000, upTo: 3_000_000 }, { max: LIMIT, deductionPercent: 30 })).toBe("unknown");
  });

  it("is unmet only when the whole range is over the limit even after the deduction", () => {
    expect(compareIncome({ over: 2_197_919, upTo: 3_000_000 }, { max: LIMIT, deductionPercent: 30 })).toBe("unmet");
    expect(compareIncome({ over: 2_197_918, upTo: 3_000_000 }, { max: LIMIT, deductionPercent: 30 })).toBe("unknown");
  });

  it("never uses the deduction to turn a result into met", () => {
    expect(compareIncome({ over: 0, upTo: LIMIT }, { max: LIMIT, deductionPercent: 30 })).toBe("met");
    expect(compareIncome({ over: 0, upTo: LIMIT + 1 }, { max: LIMIT, deductionPercent: 30 })).toBe("unknown");
  });
});

describe("compareIncome: lower limit", () => {
  const HALF = 1_282_119;

  it("is met only when the income is still enough after the deduction", () => {
    expect(compareIncome({ over: HALF, upTo: 1_800_000 }, { min: HALF, deductionPercent: 30 })).toBe("unknown");
    expect(compareIncome({ over: 1_831_599, upTo: null }, { min: HALF, deductionPercent: 30 })).toBe("met");
    expect(compareIncome({ over: HALF, upTo: null }, { min: HALF })).toBe("met");
  });

  it("is unmet when even the pre-tax income does not reach the limit", () => {
    expect(compareIncome({ over: 0, upTo: HALF }, { min: HALF, deductionPercent: 30 })).toBe("unmet");
  });
});
