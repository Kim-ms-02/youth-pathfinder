import { describe, expect, it } from "vitest";
import type { Rule } from "../src/lib/policy/eligibility";
import {
  applyNowViolations,
  countReasked,
  linkRatio,
  scoreExtraction,
  scoreStatuses,
  surveyCount,
  togetherConflicts,
  ungroundedConditions,
} from "../src/lib/score";

describe("scoreStatuses (기준 1, 2)", () => {
  it("counts matching cells, likely-for-not-eligible and likely-for-check separately, and rates by class", () => {
    const score = scoreStatuses([
      { expected: "likely", actual: "likely" },
      { expected: "check", actual: "check" },
      { expected: "check", actual: "likely" },
      { expected: "notEligible", actual: "likely" },
      { expected: "notEligible", actual: "notEligible" },
    ]);
    expect(score).toMatchObject({ total: 5, same: 3, falseLikely: 1, checkToLikely: 1 });
    expect(score.byClass).toEqual({
      likely: { total: 1, same: 1 }, check: { total: 2, same: 1 }, notEligible: { total: 2, same: 1 },
    });
  });
});

describe("surveyCount (기준 3-1)", () => {
  const rules: Rule[] = [
    { all: [
      { type: "age", min: 19, max: 34, military: { kind: "subtract", maxYears: 6 } },
      { type: "livingRegion", value: "sejong" },
      { type: "householdIncome", scope: "own", maxPercent: 60 },
    ] },
    { any: [
      { type: "livingRegion", value: "sejong" },
      { type: "sensitiveStatus", oneOf: ["careLeaver"] },
      { type: "householdIncome", scope: "withParents", maxPercent: 100 },
    ] },
  ];

  it("counts each kind of condition once, household size and income as one, and leaves out sensitive conditions", () => {
    // birth, militaryMonths, livingRegion, householdIncome.own, householdIncome.withParents
    expect(surveyCount(rules, [])).toBe(5);
  });

  it("subtracts what the free text already told", () => {
    expect(surveyCount(rules, ["birth", "livingRegion", "jobStatus"])).toBe(3);
  });
});

describe("countReasked (기준 3-2)", () => {
  it("counts questions about a condition that was already known, except benefits, which are asked again on purpose", () => {
    expect(countReasked([
      { key: "birth", known: [] },
      { key: "livingRegion", known: ["livingRegion"] },
      { key: "receivingBenefit", known: ["receivingBenefit"] },
      { key: "birthDate", known: ["birth"] },
    ])).toBe(1);
  });
});

describe("scoreExtraction (기준 4-1)", () => {
  const today = "2026-12-17";
  const expected = {
    age: 22,
    registeredRegion: { sido: "충청남도", sigungu: "천안시" },
    livingRegion: { sido: "세종특별자치시", sigungu: null },
    studentStatus: "enrolled",
    jobStatus: null,
    purpose: "housing",
  };
  const extracted = {
    birth: { earliest: "2003-12-18", latest: "2004-12-17" },
    registeredRegion: { sido: "충청남도", sigungu: "천안시" },
    livingRegion: { sido: "세종특별자치시", sigungu: null },
    studentStatus: "enrolled",
  };

  it("scores age, both regions together, status and purpose", () => {
    expect(scoreExtraction(expected, extracted, "housing", today)).toEqual({ age: true, region: true, status: true, purpose: true });
  });

  it("is wrong when only one region matches, or when something not in the text was extracted", () => {
    const score = scoreExtraction(expected, { ...extracted, livingRegion: { sido: "대전광역시", sigungu: null }, jobStatus: "unemployed" }, "housing", today);
    expect(score).toEqual({ age: true, region: false, status: false, purpose: true });
  });

  it("is wrong for an age range that also covers another age", () => {
    const score = scoreExtraction(expected, { ...extracted, birth: { earliest: "2002-12-18", latest: "2004-12-17" } }, "housing", today);
    expect(score.age).toBe(false);
  });
});

describe("ungroundedConditions (기준 4-2)", () => {
  it("counts conditions from the free text whose quote is not in what the person wrote", () => {
    expect(ungroundedConditions(
      {
        birth: { quote: "스물두 살", source: "input" },
        livingRegion: { quote: "서울에 살아요", source: "input" },
        rentType: { quote: "월세", source: "answer" },
      },
      ["세종에서 자취하는 스물두 살이에요"],
    )).toBe(1);
  });
});

describe("applyNowViolations (기준 5-2)", () => {
  it("counts '지금 신청' on a policy that is not open or always open", () => {
    expect(applyNowViolations([
      { window: "open", applyNowUrl: "https://a.go.kr/apply" },
      { window: "always", applyNowUrl: "https://a.go.kr/apply" },
      { window: "byNotice", applyNowUrl: "https://a.go.kr/apply" },
      { window: "closed", applyNowUrl: null },
    ])).toBe(1);
  });
});

describe("togetherConflicts (기준 5-3)", () => {
  it("counts pairs that cannot both be received but are both in 'apply to all'", () => {
    const policies = [
      { id: "a", exclusiveWith: [{ id: "b" }] },
      { id: "b", exclusiveWith: [] },
      { id: "c", exclusiveWith: [{ id: "a" }] },
    ];
    expect(togetherConflicts(["a", "b"], policies)).toBe(1);
    expect(togetherConflicts(["b", "c"], policies)).toBe(0);
  });
});

describe("linkRatio (기준 5-1)", () => {
  it("counts each address once and an unchecked one as a failure", () => {
    expect(linkRatio([
      { url: "https://a.go.kr/x", checked: true },
      { url: "https://a.go.kr/x", checked: true },
      { url: "https://b.go.kr/y", checked: false },
    ])).toEqual({ checked: 1, total: 2 });
  });
});
