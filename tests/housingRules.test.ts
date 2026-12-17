import { describe, expect, it } from "vitest";
import policyFile from "../data/policies.json";
import { judgeAnswer, judgeRule, type Answers, type Condition, type Rule, type Verdict } from "../src/lib/policy/eligibility";

const policyById = (id: string) => policyFile.policies.find((policy) => policy.id === id);

// Conditions outside each test are fixed as met. Whole ages are enough here; age.ts will handle birthdays.
function judge(id: string, types: string[], answers: Answers, age?: number): Verdict {
  return judgeRule(policyById(id)?.rule as Rule, (condition: Condition) => {
    if (!types.includes(condition.type)) return "met";
    if (condition.type !== "age") return judgeAnswer(condition, answers);
    if (age === undefined) return "unknown";
    const { min, max } = condition as { min?: number | null; max?: number | null };
    return age >= (min ?? 0) && age <= (max ?? Infinity) ? "met" : "unmet";
  });
}

describe("Sejong deposit guarantee fee: yearly income", () => {
  const withIncome = (over: number, upTo: number | null, age?: number) =>
    judge("569000000375", ["age", "personalIncome"], { personalIncome: { over, upTo } }, age);

  it("limits people aged 19 to 39 to 50,000,000 won", () => {
    for (const age of [19, 39]) {
      expect(withIncome(40_000_000, 50_000_000, age)).toBe("met");
      expect(withIncome(50_000_000, 60_000_000, age)).toBe("unmet");
    }
  });

  it("limits everyone else to 60,000,000 won", () => {
    for (const age of [18, 40]) {
      expect(withIncome(50_000_000, 60_000_000, age)).toBe("met");
      expect(withIncome(60_000_000, null, age)).toBe("unmet");
    }
  });

  it("depends on age only between the two limits", () => {
    expect(withIncome(50_000_000, 60_000_000)).toBe("unknown");
    expect(withIncome(60_000_000, null)).toBe("unmet");
  });
});

// The notice lets dormitory residents replace the lease contract, not the move-in registration.
describe("youth monthly rent: dormitory residents", () => {
  const inDormitory = (answers: Answers) =>
    judge("161300000099", ["rentType", "registeredAtResidence"], { rentType: "dormitory", ...answers });

  it("still need the move-in registration", () => {
    expect(inDormitory({ registeredAtResidence: true })).toBe("met");
    expect(inDormitory({ registeredAtResidence: false })).toBe("unmet");
    expect(inDormitory({})).toBe("unknown");
  });
});

describe("LH purchased rental housing: current notice", () => {
  it("opens at 10:00 on the first day and closes at 16:00 on the last", () => {
    expect(policyById("999000000021")?.window?.currentNotice).toMatchObject({
      start: "2026-12-21", startTime: "10:00", end: "2026-12-23", endTime: "16:00",
    });
  });
});
