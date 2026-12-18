import { describe, expect, it } from "vitest";
import standards from "../data/income-standards.json";
import policyFile from "../data/policies.json";
import { judgeCondition, judgePolicy, listConditions, type Condition, type Profile, type Rule } from "../src/lib/policy/eligibility";

const context = { today: "2026-12-18", standards };
const judge = (condition: Condition, profile: Profile) => judgeCondition(condition, profile, context);
const sejong = { sido: "세종특별자치시", sigungu: null };
const seoul = { sido: "서울특별시", sigungu: "마포구" };

describe("regions", () => {
  it("never uses the place someone lives as their registered address", () => {
    const registered = { type: "registeredRegion", value: "sejong" };
    expect(judge(registered, { livingRegion: sejong })).toBe("unknown");
    expect(judge(registered, { livingRegion: sejong, registeredRegion: seoul })).toBe("unmet");
    expect(judge(registered, { livingRegion: seoul, registeredRegion: sejong })).toBe("met");
  });
});

describe("household income", () => {
  const rent: Condition = {
    type: "householdIncome", scope: "own", table: "medianIncome", standardYear: 2026, maxPercent: 60, deduction: { percent: 30 },
  };
  const lease: Condition = {
    type: "householdIncome", scope: "own", table: "urbanWorkerIncome", standardYear: 2026, maxPercent: 100, maxPercentBySize: { "1": 120, "2": 110 },
  };
  const own = (size: number, over: number, upTo: number | null): Profile => ({ "householdIncome.own": { size, monthly: { over, upTo } } });

  it("uses the amount for the household size, rounded as in the notices", () => {
    expect(judge(rent, own(1, 0, 1_538_543))).toBe("met");
    expect(judge(rent, own(1, 0, 1_538_544))).toBe("unknown");
    expect(judge(rent, own(2, 1_538_543, 2_519_575))).toBe("met");
  });

  it("applies the deduction before calling it unmet", () => {
    expect(judge(rent, own(1, 1_538_543, 2_000_000))).toBe("unknown");
    expect(judge(rent, own(1, 2_197_919, null))).toBe("unmet");
  });

  it("uses the higher percentage for small households", () => {
    expect(judge(lease, own(1, 0, 4_576_036))).toBe("met");
    expect(judge(lease, own(1, 4_576_036, null))).toBe("unmet");
    expect(judge(lease, own(3, 0, 8_168_429))).toBe("met");
  });

  it("keeps incomes of different households apart", () => {
    expect(judge({ ...rent, scope: "withParents" }, own(1, 0, 1_000_000))).toBe("unknown");
  });

  it("is unknown without a standard year, a year in the table, or an amount for the size", () => {
    expect(judge({ ...lease, standardYear: null }, own(1, 0, 1_000_000))).toBe("unknown");
    expect(judge({ ...lease, standardYear: 2025 }, own(1, 0, 1_000_000))).toBe("unknown");
    expect(judge(lease, own(7, 0, 1_000_000))).toBe("unknown");
  });

  it("never rules out seven or more people by the amount for seven", () => {
    expect(judge(rent, own(7, 0, 1_000_000))).toBe("met");
    expect(judge(rent, own(7, 20_000_000, null))).toBe("unknown");
  });

  it("is unknown where only a possible bonus for small households would let someone in", () => {
    const perHousehold: Condition = { ...lease, maxPercentBySize: undefined, unsurePercentBySize: { "1": 120, "2": 110 } };
    expect(judge(perHousehold, own(1, 0, 3_813_363))).toBe("met");
    expect(judge(perHousehold, own(1, 3_813_363, 4_000_000))).toBe("unknown");
    expect(judge(perHousehold, own(1, 4_576_036, null))).toBe("unmet");
    expect(judge(perHousehold, own(2, 5_866_270, 6_452_897))).toBe("unknown");
    expect(judge(perHousehold, own(3, 8_168_429, null))).toBe("unmet");
  });

  it("reads LH jeonse rental ranks 2 and 3 with the 2026 table, without the small household bonus", () => {
    const jeonse = policyFile.policies.find(({ id }) => id === "999000000022");
    const incomes = listConditions(jeonse?.rule as Rule).filter(({ type }) => type === "householdIncome");
    expect(incomes.map(({ scope }) => scope)).toEqual(["withParents", "self"]);
    for (const income of incomes) {
      expect(income).toMatchObject({ table: "urbanWorkerIncome", standardYear: 2026, maxPercent: 100, unsurePercentBySize: { "1": 120, "2": 110 } });
      expect(income["maxPercentBySize"]).toBeUndefined();
    }
    expect(judge(incomes[0] as Condition, { "householdIncome.withParents": { size: 4, monthly: { over: 5_000_000, upTo: 5_500_000 } } })).toBe("met");
  });
});

describe("personal income", () => {
  const couple: Condition = { type: "personalIncome", scope: "couple", max: 50_000_000 };

  it("compares a monthly limit with the yearly answer", () => {
    const monthly: Condition = { type: "personalIncome", scope: "self", period: "month", maxExclusive: 3_000_000 };
    expect(judge(monthly, { "personalIncome.self": { over: 0, upTo: 35_999_999 } })).toBe("met");
    expect(judge(monthly, { "personalIncome.self": { over: 35_999_999, upTo: null } })).toBe("unmet");
  });

  it("needs some income when the policy does", () => {
    const account: Condition = { type: "personalIncome", scope: "self", minExclusive: 0, max: 70_000_000 };
    expect(judge(account, { "personalIncome.self": { over: -1, upTo: 0 } })).toBe("unmet");
    expect(judge(account, { "personalIncome.self": { over: 0, upTo: 70_000_000 } })).toBe("met");
    expect(judge(account, {})).toBe("unknown");
  });

  it("uses the person's own income for a couple limit only when they are single", () => {
    const self = { "personalIncome.self": { over: 0, upTo: 30_000_000 } };
    expect(judge(couple, { ...self, maritalStatus: "single" })).toBe("met");
    expect(judge(couple, { ...self, maritalStatus: "married" })).toBe("unknown");
    expect(judge(couple, self)).toBe("unknown");
    expect(judge(couple, { ...self, maritalStatus: "married", "personalIncome.couple": { over: 50_000_000, upTo: null } })).toBe("unmet");
  });

  it("is unmet when one person alone is over the couple limit", () => {
    expect(judge(couple, { "personalIncome.self": { over: 50_000_000, upTo: null } })).toBe("unmet");
  });
});

describe("home, car and other amounts", () => {
  it("connects the person's own home with the household's", () => {
    const self = { type: "homeless", scope: "self" };
    const household = { type: "homeless", scope: "household" };
    expect(judge(self, { "homeless.household": true })).toBe("met");
    expect(judge(household, { "homeless.self": false })).toBe("unmet");
    expect(judge(household, { "homeless.self": true })).toBe("unknown");
    expect(judge(self, { "homeless.household": false })).toBe("unknown");
  });

  it("treats a limit of zero as having no car", () => {
    const noCar = { type: "carValue", scope: "self", max: 0 };
    expect(judge(noCar, { "carValue.self": { over: -1, upTo: 0 } })).toBe("met");
    expect(judge(noCar, { "carValue.self": { over: 0, upTo: 45_420_000 } })).toBe("unmet");
  });

  it("compares assets only within the same scope", () => {
    const household = { type: "assets", scope: "household", max: 122_000_000 };
    expect(judge(household, { "assets.self": { over: 0, upTo: 1 } })).toBe("unknown");
    expect(judge(household, { "assets.household": { over: 0, upTo: 122_000_000 } })).toBe("met");
  });

  it("compares deposits and rent", () => {
    expect(judge({ type: "deposit", max: 300_000_000 }, { deposit: { over: 200_000_000, upTo: 300_000_000 } })).toBe("met");
    expect(judge({ type: "monthlyRent", max: 600_000 }, { monthlyRent: { over: 600_000, upTo: null } })).toBe("unmet");
  });
});

describe("benefits and sensitive groups", () => {
  it("is unknown for benefits nobody has asked about", () => {
    const condition = { type: "receivingBenefit", noneOf: ["jeonseLoan", "mortgage"] };
    expect(judge(condition, { receivingBenefit: { publicRental: false } })).toBe("unknown");
    expect(judge(condition, { receivingBenefit: { jeonseLoan: false } })).toBe("unknown");
    expect(judge(condition, { receivingBenefit: { jeonseLoan: false, mortgage: false } })).toBe("met");
    expect(judge(condition, { receivingBenefit: { mortgage: true } })).toBe("unmet");
  });

  it("uses a sensitive group only when the person mentioned it", () => {
    const condition = { type: "sensitiveStatus", oneOf: ["nearPoor", "singleParentFamily"] };
    expect(judge(condition, {})).toBe("unknown");
    expect(judge(condition, { sensitiveStatus: { nearPoor: true } })).toBe("met");
    expect(judge(condition, { sensitiveStatus: { nearPoor: false } })).toBe("unknown");
  });
});

describe("school", () => {
  const year = (length: number, current: number): Profile => ({
    studentStatus: "enrolled", schoolYear: { school: length > 3 ? "university" : "college", length, year: current },
  });

  it("compares the school year by type of school", () => {
    const condition = { type: "schoolYear", minYear: { university: 3, college: 2 } };
    expect(judge(condition, year(4, 3))).toBe("met");
    expect(judge(condition, year(4, 2))).toBe("unmet");
    expect(judge(condition, year(2, 2))).toBe("met");
    expect(judge(condition, { studentStatus: "expectedGraduate", schoolYear: { school: "highSchool", length: 3, year: 3 } })).toBe("unmet");
  });

  it("is unknown when the rest of this school year decides whether two years are left", () => {
    const condition = { type: "schoolYear", maxYearsLeft: 2 };
    expect(judge(condition, year(4, 3))).toBe("met");
    expect(judge(condition, year(4, 2))).toBe("unknown");
    expect(judge(condition, year(4, 1))).toBe("unmet");
  });

  it("does not need the year of someone who is not in school", () => {
    expect(judge({ type: "schoolYear", maxYearsLeft: 2 }, { studentStatus: "graduated" })).toBe("unmet");
  });

  it("counts years left to graduate only for the schools the condition names", () => {
    const condition = { type: "schoolYear", maxYearsLeft: 2, schools: ["university", "college"] };
    expect(judge(condition, year(4, 3))).toBe("met");
    expect(judge(condition, { studentStatus: "enrolled", schoolYear: { school: "highSchool", length: 3, year: 3 } })).toBe("unmet");
    expect(judge(condition, { studentStatus: "highSchool" })).toBe("unmet");
  });

  it("does not treat high school seniors as university students about to graduate", () => {
    const highSchool: Profile = { studentStatus: "highSchool", schoolYear: { school: "highSchool", length: 3, year: 3 } };
    // Sejong administrative internship, national training card, challenge support program.
    for (const id of ["569000000346", "149200000026", "149200005033"]) {
      const policy = policyFile.policies.find((candidate) => candidate.id === id);
      const school = listConditions(policy?.rule as Rule).filter(({ type }) => type === "studentStatus" || type === "schoolYear");
      expect(school.map((condition) => judge(condition, highSchool))).not.toContain("met");
    }
    expect(judge({ type: "studentStatus", oneOf: ["expectedGraduate"] }, highSchool)).toBe("unmet");
  });

  it("knows that students have not graduated", () => {
    const condition = { type: "timeSinceGraduation", maxYears: 2 };
    expect(judge(condition, { studentStatus: "highSchool" })).toBe("unmet");
    expect(judge(condition, { studentStatus: "enrolled" })).toBe("unmet");
    expect(judge(condition, { studentStatus: "graduated" })).toBe("unknown");
    expect(judge(condition, { studentStatus: "graduated", timeSinceGraduation: "within2Years" })).toBe("met");
    expect(judge(condition, { timeSinceGraduation: "over2Years" })).toBe("unmet");
  });
});

describe("judgePolicy", () => {
  const married = { type: "maritalStatus", oneOf: ["married"] };
  const insured = { type: "depositInsured", value: true };
  const registered = { type: "registeredAtResidence", value: true };
  const policy = (rule: Rule) => ({ id: "p", rule });

  it("is likely only when everything is met", () => {
    const rule = { all: [insured, registered] };
    expect(judgePolicy(policy(rule), { depositInsured: true, registeredAtResidence: true }, context))
      .toEqual({ id: "p", status: "likely", unmet: [], unknown: [] });
    expect(judgePolicy(policy(rule), { depositInsured: true }, context))
      .toEqual({ id: "p", status: "check", unmet: [], unknown: [registered] });
    expect(judgePolicy(policy(rule), { depositInsured: false }, context))
      .toEqual({ id: "p", status: "notEligible", unmet: [insured], unknown: [] });
  });

  it("lists every way out of an any group that failed, and skips groups already settled", () => {
    const rule = { all: [{ any: [married, insured] }, registered] };
    expect(judgePolicy(policy(rule), { maritalStatus: "single", depositInsured: false }, context).unmet).toEqual([married, insured]);
    expect(judgePolicy(policy(rule), { maritalStatus: "married" }, context).unknown).toEqual([registered]);
  });
});

describe("judgePolicy: groups the agent never asks about", () => {
  const rested = { type: "jobSeekerRegistered", value: true };
  const group = { type: "sensitiveStatus", oneOf: ["careLeaver"] };
  const insured = { type: "depositInsured", value: true };
  const rule = { all: [insured, { any: [rested, group] }] };
  const judgeRules = (profile: Profile) => judgePolicy({ id: "p", rule }, profile, context);

  it("is not eligible, except for the group, when only the group is left unknown", () => {
    expect(judgeRules({ depositInsured: true, jobSeekerRegistered: false }))
      .toEqual({ id: "p", status: "notEligible", unmet: [rested], unknown: [], exceptFor: [group] });
  });

  it("still needs checking while another condition is unknown", () => {
    expect(judgeRules({ jobSeekerRegistered: false }).status).toBe("check");
    expect(judgeRules({ depositInsured: true }).status).toBe("check");
  });

  it("offers no exception when the group would not help, and needs none when the person is in it", () => {
    expect(judgeRules({ depositInsured: false, jobSeekerRegistered: false })).not.toHaveProperty("exceptFor");
    expect(judgeRules({ depositInsured: true, jobSeekerRegistered: false, sensitiveStatus: { careLeaver: true } }).status).toBe("likely");
  });
});
