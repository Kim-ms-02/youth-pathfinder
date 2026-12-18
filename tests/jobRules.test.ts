import { describe, expect, it } from "vitest";
import standards from "../data/income-standards.json";
import policyFile from "../data/policies.json";
import { judgeAnswer, judgeCondition, judgeRule, listConditions, type Answers, type Profile, type Rule } from "../src/lib/policy/eligibility";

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

// Only work and business registration are judged; everything else is fixed as met.
const judgeWork = (id: string, answers: Answers) =>
  judgeRule(policyById(id)?.rule as Rule, (condition) =>
    condition.type === "jobStatus" || condition.type === "businessRegistered" ? judgeAnswer(condition, answers) : "met",
  );

// Job seeker allowance, interview suit rental, work experience.
describe.each(["569000000390", "569000000391", "149200005006"])("freelancers without a business registration: %s", (id) => {
  it("are unknown, because the notice does not say whether they count as not employed", () => {
    expect(judgeWork(id, { jobStatus: "selfEmployed", businessRegistered: false })).toBe("unknown");
    expect(judgeWork(id, { jobStatus: "selfEmployed" })).toBe("unknown");
  });

  it("still rules out registered businesses and full time workers", () => {
    expect(judgeWork(id, { jobStatus: "selfEmployed", businessRegistered: true })).toBe("unmet");
    expect(judgeWork(id, { jobStatus: "over30Hours" })).toBe("unmet");
    expect(judgeWork(id, { jobStatus: "under30Hours" })).toBe("met");
  });
});

describe("national employment support: remote university students", () => {
  it("are unknown, because the agency page does not say whether they count as enrolled", () => {
    const support = policyById("149200005007");
    const judge = (studentStatus: string) =>
      judgeRule(support?.rule as Rule, (condition) =>
        condition.type === "studentStatus" ? judgeAnswer(condition, { studentStatus }) : condition.type === "schoolYear" ? "unknown" : "met",
      );
    expect(judge("remoteUniversity")).toBe("unknown");
    expect(judge("enrolled")).toBe("unmet");
    expect(judge("graduated")).toBe("met");
  });
});

describe("youth challenge programme: students and people aged 35 to 39", () => {
  const challenge = policyById("149200005033");

  it("counts university students about to graduate as still in an education course", () => {
    const school = listConditions(challenge?.rule as Rule).filter(({ type }) => type === "studentStatus");
    expect(school.length).toBeGreaterThan(0);
    for (const condition of school) expect(judgeAnswer(condition, { studentStatus: "expectedGraduate" })).toBe("unmet");
  });

  it("needs no recent work, study or training for people aged 35 to 39 as well", () => {
    const branches = (challenge?.rule as { any: Rule[] }).any;
    const older = branches.find((branch) => listConditions(branch).some((condition) => condition.type === "age" && condition["min"] === 35));
    const judge = (answers: Answers) =>
      judgeRule(older as Rule, (condition) => (condition.type === "age" ? "met" : judgeAnswer(condition, answers)));
    const idle = { studentStatus: "graduated", jobStatus: "unemployed", inactivePeriod: { from: 12, to: null } };
    expect(judge({ ...idle, jobStatus: "over30Hours" })).toBe("unmet");
    expect(judge({ ...idle, inactivePeriod: { from: 0, to: 2 } })).toBe("unmet");
    expect(judge({ ...idle, studentStatus: "enrolled" })).toBe("unmet");
    expect(judge(idle)).toBe("unknown");
  });
});

describe("Sejong administrative internship: working hours", () => {
  it("asks people to check they can work weekdays from 9 to 16 for four weeks, without judging their job", () => {
    const internship = policyById("569000000346");
    expect(listConditions(internship?.rule as Rule).some(({ type }) => type === "jobStatus")).toBe(false);
    expect(internship?.checkBeforeApply).toContainEqual(expect.objectContaining({
      quote: "(근무시간) 주 5일, 1일 6시간(9:00 ~ 16:00 / 점심시간 제외)",
    }));
  });
});
