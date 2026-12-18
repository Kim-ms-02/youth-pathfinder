import { describe, expect, it } from "vitest";
import policyFile from "../data/policies.json";
import standards from "../data/income-standards.json";
import { countRemaining, pickCandidates, rankQuestions } from "../src/lib/policy/candidates";
import type { Policy, Profile } from "../src/lib/policy/eligibility";

const context = { today: "2026-12-18", standards };
const policies = policyFile.policies as unknown as Policy[];
const housing = pickCandidates(policies, "housing");
const job = pickCandidates(policies, "job");
const make = (id: string, rule: Policy["rule"]): Policy => ({ id, purposes: ["job"], rule });

describe("pickCandidates", () => {
  it("chooses by purpose only, without dropping anyone by address", () => {
    expect([housing.length, job.length]).toEqual([9, 9]);
  });
});

describe("rankQuestions", () => {
  const working = { type: "jobStatus", oneOf: ["unemployed"] };
  const registered = { type: "jobSeekerRegistered", value: true };
  const three = [make("a", working), make("b", { all: [working, registered] }), make("c", working)];

  it("puts the question that can change the most policies first", () => {
    const ranks = rankQuestions(three, {}, context);
    expect(ranks.map(({ key, changes }) => [key, changes])).toEqual([["jobStatus", 3], ["jobSeekerRegistered", 1]]);
  });

  it("tells how many policies remain for each answer", () => {
    const [job] = rankQuestions(three, {}, context);
    const remaining = new Map(job?.outcomes.map(({ value, remaining }) => [value, remaining]));
    expect(remaining.get("unemployed")).toBe(3);
    expect(remaining.get("over30Hours")).toBe(0);
  });

  it("drops questions that are answered, skipped, or cannot change anything", () => {
    const keys = (profile: Profile, skip: string[] = []) => rankQuestions(three, profile, context, skip).map(({ key }) => key);
    expect(keys({ jobStatus: "unemployed" })).toEqual(["jobSeekerRegistered"]);
    expect(keys({}, ["jobStatus"])).toEqual(["jobSeekerRegistered"]);
    expect(keys({ jobStatus: "over30Hours" })).toEqual([]);
  });

  it("does not ask again when an answer crosses a limit and leaves the condition unknown", () => {
    const rule = { type: "personalIncome", scope: "self", max: 50_000_000 };
    const crossing = { "personalIncome.self": { over: 49_000_000, upTo: 51_000_000 } };
    expect(rankQuestions([make("a", rule)], crossing, context)).toEqual([]);
  });

  it("still asks about benefits when the person mentioned only some of them", () => {
    const rule = { type: "receivingBenefit", noneOf: ["jeonseLoan", "mortgage"] };
    const keys = rankQuestions([make("a", rule)], { receivingBenefit: { mortgage: false } }, context).map(({ key }) => key);
    expect(keys).toEqual(["receivingBenefit"]);
  });

  it("never offers sensitive groups or conditions without a standard year", () => {
    const rule = { any: [
      { type: "sensitiveStatus", oneOf: ["nearPoor"] },
      { type: "householdIncome", scope: "self", table: "urbanWorkerIncome", standardYear: null, maxPercent: 100 },
    ] };
    expect(rankQuestions([make("a", rule)], {}, context)).toEqual([]);
  });

  it("asks for military service only when the age alone does not settle it", () => {
    const rule = { type: "age", basis: { kind: "applicationDate" }, min: 15, max: 34, military: { kind: "subtract", maxYears: 5 } };
    const keys = (birth: string) =>
      rankQuestions([make("a", rule)], { birth: { earliest: birth, latest: birth } }, context).map(({ key }) => key);
    expect(keys("1990-06-01")).toEqual(["militaryMonths"]);
    expect(keys("2000-06-01")).toEqual([]);
  });

  it("asks for the exact birthday when only the age is known and it matters", () => {
    const rule = { type: "age", basis: { kind: "birthDate" }, minBirthDate: "1991-01-01", maxBirthDate: null, military: null };
    const ranks = rankQuestions([make("a", rule)], { birth: { earliest: "1990-12-19", latest: "1991-12-18" } }, context);
    expect(ranks.map(({ key }) => key)).toEqual(["birthDate"]);
  });

  it("asks about marriage before a couple's income", () => {
    const rule = { type: "personalIncome", scope: "couple", max: 50_000_000 };
    const keys = (profile: Profile) => rankQuestions([make("a", rule)], profile, context).map(({ key }) => key);
    expect(keys({ maritalStatus: "single" })).toEqual(["personalIncome.self"]);
    expect(keys({ maritalStatus: "married" })).toEqual(["personalIncome.couple"]);
  });
});

describe("rankQuestions with the real policies", () => {
  it.each([["housing", housing], ["job", job]])("can judge and rank every %s policy from nothing", (_, candidates) => {
    expect(countRemaining(candidates, {}, context)).toBe(9);
    const ranks = rankQuestions(candidates, {}, context);
    expect(ranks.length).toBeGreaterThan(5);
    expect(ranks.every(({ changes, outcomes }) => changes > 0 && outcomes.length > 1)).toBe(true);
    expect(ranks.map(({ key }) => key)).not.toContain("sensitiveStatus");
  });

  it("uses the limits of the remaining policies as income brackets", () => {
    const account = housing.filter(({ id }) => id === "161300000088");
    const income = rankQuestions(account, {}, context).find(({ key }) => key === "personalIncome.self");
    expect(income?.outcomes.map(({ value }) => value)).toEqual([
      { over: -1, upTo: 0 }, { over: 0, upTo: 70_000_000 }, { over: 70_000_000, upTo: null },
    ]);
  });
});
