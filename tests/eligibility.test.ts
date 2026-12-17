import { describe, expect, it } from "vitest";
import { compareIncome, judgeAnswer, judgeRule, type Condition, type Verdict } from "../src/lib/policy/eligibility";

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

describe("judgeRule", () => {
  const leaf = (verdict: Verdict, unclear = false) => ({ type: verdict, ...(unclear ? { unclear } : {}) });
  const judge = (condition: Condition) => condition.type as Verdict;

  it("needs every condition of an all group", () => {
    expect(judgeRule({ all: [leaf("met"), leaf("met")] }, judge)).toBe("met");
    expect(judgeRule({ all: [leaf("met"), leaf("unknown")] }, judge)).toBe("unknown");
    expect(judgeRule({ all: [leaf("unknown"), leaf("unmet")] }, judge)).toBe("unmet");
  });

  it("needs one condition of an any group", () => {
    expect(judgeRule({ any: [leaf("unmet"), leaf("met"), leaf("unknown")] }, judge)).toBe("met");
    expect(judgeRule({ any: [leaf("unmet"), leaf("unknown")] }, judge)).toBe("unknown");
    expect(judgeRule({ any: [leaf("unmet"), leaf("unmet")] }, judge)).toBe("unmet");
  });

  it("judges nested groups", () => {
    expect(judgeRule({ all: [leaf("met"), { any: [leaf("unmet"), { all: [leaf("met")] }] }] }, judge)).toBe("met");
  });

  it("stays unknown when the notice is unclear, even if the person fits the condition", () => {
    expect(judgeRule(leaf("met", true), judge)).toBe("unknown");
    expect(judgeRule(leaf("unmet", true), judge)).toBe("unmet");
    expect(judgeRule({ any: [leaf("met", true), leaf("met")] }, judge)).toBe("met");
  });
});

describe("judgeAnswer", () => {
  it("is unknown until the person answers", () => {
    expect(judgeAnswer({ type: "jobStatus", oneOf: ["unemployed"] }, {})).toBe("unknown");
    expect(judgeAnswer({ type: "receivingBenefit", noneOf: ["unemploymentBenefit"] }, {})).toBe("unknown");
    expect(judgeAnswer({ type: "personalIncome", max: 100 }, {})).toBe("unknown");
  });

  it("compares choices, yes or no answers and lists", () => {
    expect(judgeAnswer({ type: "jobStatus", oneOf: ["unemployed"] }, { jobStatus: "unemployed" })).toBe("met");
    expect(judgeAnswer({ type: "jobStatus", oneOf: ["unemployed"] }, { jobStatus: "over30Hours" })).toBe("unmet");
    expect(judgeAnswer({ type: "businessRegistered", value: false }, { businessRegistered: false })).toBe("met");
    expect(judgeAnswer({ type: "receivingBenefit", noneOf: ["a"] }, { receivingBenefit: [] })).toBe("met");
    expect(judgeAnswer({ type: "receivingBenefit", noneOf: ["a"] }, { receivingBenefit: ["a", "b"] })).toBe("unmet");
  });

  it("treats a monthly limit of under 3,000,000 won as not including 3,000,000", () => {
    const limit = { type: "personalIncome", period: "month", maxExclusive: 3_000_000 } as const;
    expect(judgeAnswer(limit, { personalIncome: { over: 0, upTo: 2_999_999 } })).toBe("met");
    expect(judgeAnswer(limit, { personalIncome: { over: 2_999_999, upTo: null } })).toBe("unmet");
    expect(judgeAnswer(limit, { personalIncome: { over: 2_000_000, upTo: 3_000_000 } })).toBe("unknown");
  });

  it("refuses a condition it cannot judge instead of guessing", () => {
    expect(() => judgeAnswer({ type: "age", min: 19 }, {})).toThrow();
  });
});
