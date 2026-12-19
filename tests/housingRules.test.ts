import { describe, expect, it } from "vitest";
import standards from "../data/income-standards.json";
import policyFile from "../data/policies.json";
import {
  judgeAnswer, judgeCondition, judgeRule, listConditions, type Answers, type Condition, type Rule, type Verdict,
} from "../src/lib/policy/eligibility";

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
  const ageAndIncome = (answers: Answers, age?: number) =>
    judge("569000000375", ["age", "personalIncome", "maritalStatus"], answers, age);
  const withIncome = (over: number, upTo: number | null, age?: number) =>
    ageAndIncome({ maritalStatus: "single", personalIncome: { over, upTo } }, age);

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

  // Newlyweds have a higher limit on the couple's income, which is never asked.
  it("stays unknown for married people at any income and age", () => {
    for (const age of [18, 30, 40, undefined]) {
      expect(ageAndIncome({ maritalStatus: "married", personalIncome: { over: 0, upTo: 50_000_000 } }, age)).toBe("unknown");
      expect(ageAndIncome({ maritalStatus: "married", personalIncome: { over: 60_000_000, upTo: null } }, age)).toBe("unknown");
      expect(ageAndIncome({ maritalStatus: "married" }, age)).toBe("unknown");
    }
  });

  it("does not rule anyone out by income until the marital status is known", () => {
    expect(ageAndIncome({ personalIncome: { over: 60_000_000, upTo: null } }, 30)).toBe("unknown");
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

// The sources only say "무주택 청년" (2026-12-19 decision): the person's own home counts, parents' homes only
// through the parents' household assets, and a spouse's home is not asked, so married people are unknown.
describe("youth monthly rent: whose homes count", () => {
  const context = { today: "2026-12-19", standards };
  const homes = (profile: Answers) =>
    judgeRule(policyById("161300000099")?.rule as Rule, (condition: Condition) =>
      ["homeless", "maritalStatus"].includes(condition.type) ? judgeCondition(condition, profile, context) : "met");

  it("looks at the person's own home, not at the parents' home in the same registered household", () => {
    expect(homes({ maritalStatus: "single", "homeless.self": true, "homeless.household": false })).toBe("met");
    expect(homes({ maritalStatus: "single", "homeless.self": true })).toBe("met");
  });

  it("leaves married people unknown, because a spouse's home is not asked", () => {
    expect(homes({ maritalStatus: "married", "homeless.self": true })).toBe("unknown");
    expect(homes({ "homeless.self": true })).toBe("unknown");
  });

  it("rules out anyone who owns a home", () => {
    expect(homes({ maritalStatus: "single", "homeless.self": false })).toBe("unmet");
    expect(homes({ maritalStatus: "married", "homeless.self": false })).toBe("unmet");
  });

  it("no longer has a whole-household homeless condition", () => {
    const conditions = listConditions(policyById("161300000099")?.rule as Rule);
    expect(conditions.filter(({ type, scope }) => type === "homeless" && scope === "household")).toEqual([]);
  });
});

describe("LH jeonse rental: who can apply at all", () => {
  const jeonse = policyById("999000000022");
  const context = { today: "2026-12-18", standards };

  it("needs the applicant not to be married, as in the 2026 youth jeonse rental notice", () => {
    const judgeMarriage = (maritalStatus: string) =>
      judgeRule(jeonse?.rule as Rule, (condition) => (condition.type === "maritalStatus" ? judgeAnswer(condition, { maritalStatus }) : "met"));
    expect(judgeMarriage("married")).toBe("unmet");
    expect(judgeMarriage("single")).toBe("met");
  });

  it("judges rank 3 by the applicant's own income, against the 2026 one person amount", () => {
    const rankThree = listConditions(jeonse?.rule as Rule).filter(({ quote }) => String(quote).startsWith("3순위"));
    expect(rankThree.map(({ type }) => type)).not.toContain("householdIncome");
    const incomes = rankThree.filter(({ type }) => type === "personalIncome");
    expect(incomes.length).toBeGreaterThan(0);
    const judgeIncome = (over: number, upTo: number | null) =>
      judgeRule(jeonse?.rule as Rule, (condition) => {
        if (condition.type === "personalIncome") return judgeCondition(condition, { "personalIncome.self": { over, upTo } }, context);
        // Only rank 3 can be met here.
        if (condition.type === "householdIncome" || condition.type === "sensitiveStatus") return "unmet";
        return "met";
      });
    expect(judgeIncome(-1, 0)).toBe("met");
    expect(judgeIncome(40_000_000, 45_760_356)).toBe("met");
    expect(judgeIncome(45_760_356, 50_000_000)).toBe("unknown");
    expect(judgeIncome(54_912_432, null)).toBe("unmet");
  });
});

describe("LH purchased rental housing: current notice", () => {
  it("opens at 10:00 on the first day and closes at 16:00 on the last", () => {
    expect(policyById("999000000021")?.window?.currentNotice).toMatchObject({
      start: "2026-12-21", startTime: "10:00", end: "2026-12-23", endTime: "16:00",
    });
  });
});
