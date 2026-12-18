import { describe, expect, it } from "vitest";
import standards from "../data/income-standards.json";
import policyFile from "../data/policies.json";
import { judgeAnswer, judgeCondition, judgeRule, type Answers, type Profile, type Rule } from "../src/lib/policy/eligibility";

const policyById = (id: string) => policyFile.policies.find((policy) => policy.id === id);

describe("national employment support: high school students", () => {
  const support = policyById("149200005007");
  const judge = (answers: Profile) =>
    judgeRule(support?.rule as Rule, (condition) =>
      condition.type === "studentStatus" || condition.type === "schoolYear"
        ? judgeCondition(condition, answers, { today: "2026-12-18", standards })
        : "met",
    );
  const highSchool = (year?: number): Profile => ({
    studentStatus: "highSchool", ...(year ? { schoolYear: { school: "highSchool", length: 3, year } } : {}),
  });

  it("lets seniors about to graduate take part, like university students about to graduate", () => {
    expect(judge(highSchool(3))).toBe("met");
    expect(judge(highSchool(2))).toBe("unmet");
    expect(judge(highSchool())).toBe("unknown");
  });
});

describe("Sejong interview suit rental", () => {
  const suit = policyById("569000000391");
  // Age has its own code later, so it is fixed as met here.
  const judge = (answers: Answers) =>
    judgeRule(suit?.rule as Rule, (condition) =>
      condition.type === "age"
        ? "met"
        : judgeAnswer(condition, {
            registeredRegion: "sejong", sejongCompanyInterview: false, jobStatus: "unemployed", ...answers,
          }),
    );

  it("does not need the job seeker registration to be judged", () => {
    expect(judge({ studentStatus: "graduated" })).toBe("met");
    expect(judge({ studentStatus: "graduated", jobSeekerRegistered: false })).toBe("met");
    expect(suit?.checkBeforeApply?.some(({ label }) => label.includes("구직등록"))).toBe(true);
  });

  it.each(["expectedGraduate", "graduated", "none"])("accepts %s", (studentStatus) => {
    expect(judge({ studentStatus })).toBe("met");
  });

  // The agency page has no graduation condition, but the government API does.
  it.each(["enrolled", "onLeave", "remoteUniversity"])("stays unknown for %s", (studentStatus) => {
    expect(judge({ studentStatus })).toBe("unknown");
  });

  it("is still ruled out by other conditions", () => {
    expect(judge({ studentStatus: "enrolled", jobStatus: "over30Hours" })).toBe("unmet");
  });
});

describe("youth challenge programme: time away from work and study", () => {
  const challenge = policyById("149200005033");
  // Aged 18 to 34, outside Sejong, and not in one of the groups the agent never asks about.
  const judge = (answers: Answers) =>
    judgeRule(challenge?.rule as Rule, (condition) => {
      if (condition.type === "age") return condition["max"] === 34 ? "met" : "unmet";
      if (condition.type === "sensitiveStatus" || condition.type === "registeredRegion") return "unmet";
      return judgeAnswer(condition, { studentStatus: "graduated", jobStatus: "unemployed", ...answers });
    });
  const sixMonths = { from: 6, to: null };
  const underSixMonths = { from: 0, to: 5 };

  it("is met after six months or more", () => {
    expect(judge({ inactivePeriod: sixMonths })).toBe("met");
  });

  it("is unknown, not unmet, under six months because of the high school graduate exception", () => {
    expect(judge({ inactivePeriod: underSixMonths })).toBe("unknown");
    expect(judge({ studentStatus: "onLeave", inactivePeriod: underSixMonths })).toBe("unknown");
    expect(judge({})).toBe("unknown");
  });

  it("is unmet for people who are studying or working 30 hours or more", () => {
    for (const inactivePeriod of [sixMonths, underSixMonths, undefined]) {
      expect(judge({ studentStatus: "enrolled", inactivePeriod })).toBe("unmet");
      expect(judge({ studentStatus: "remoteUniversity", inactivePeriod })).toBe("unmet");
      expect(judge({ jobStatus: "over30Hours", inactivePeriod })).toBe("unmet");
    }
  });

  it("tells every user about the exception", () => {
    expect(challenge?.resultNotes).toContainEqual({
      text: "고등학교 졸업 후 진학하지 않은 사람 등은 6개월 미만이어도 참여할 수 있어요", when: null,
    });
  });
});
