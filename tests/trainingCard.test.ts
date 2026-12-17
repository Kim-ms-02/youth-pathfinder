import { describe, expect, it } from "vitest";
import policyFile from "../data/policies.json";
import { judgeAnswer, judgeRule, type Answers, type Rule } from "../src/lib/policy/eligibility";

// 국민내일배움카드
const card = policyFile.policies.find(({ id }) => id === "149200000026");

// Age and school year have their own code later, so they are fixed here.
function judgeCard(answers: Answers, schoolYear: "met" | "unmet" = "met") {
  return judgeRule(card?.rule as Rule, (condition) => {
    if (condition.type === "age") return "met";
    if (condition.type === "schoolYear") return schoolYear;
    return judgeAnswer(condition, answers);
  });
}

const notStudent: Answers = { studentStatus: "graduated", receivingBenefit: [] };
const employee: Answers = { ...notStudent, jobStatus: "over30Hours" };
const selfEmployed: Answers = { ...notStudent, jobStatus: "selfEmployed" };

describe("training card: students and job seekers", () => {
  it("does not look at income", () => {
    expect(judgeCard({ ...notStudent, jobStatus: "unemployed" })).toBe("met");
    expect(judgeCard({ studentStatus: "enrolled", receivingBenefit: [], jobStatus: "unemployed" })).toBe("met");
    expect(judgeCard({ ...notStudent, jobStatus: "unemployed", personalIncome: { over: 5_000_000, upTo: null } })).toBe("met");
  });

  it("still excludes students with more than two years left", () => {
    expect(judgeCard({ studentStatus: "enrolled", receivingBenefit: [], jobStatus: "unemployed" }, "unmet")).toBe("unmet");
  });

  it("is unknown while the job status is unknown", () => {
    expect(judgeCard(notStudent)).toBe("unknown");
  });
});

describe("training card: employees", () => {
  it("is unknown until the pay is known", () => {
    expect(judgeCard(employee)).toBe("unknown");
  });

  it("is met when the pay is under 3,000,000 won a month", () => {
    expect(judgeCard({ ...employee, personalIncome: { over: 2_000_000, upTo: 2_999_999 } })).toBe("met");
  });

  it("depends on the employer when the pay is 3,000,000 won or more", () => {
    const wellPaid: Answers = { ...employee, personalIncome: { over: 2_999_999, upTo: 4_000_000 } };
    expect(judgeCard(wellPaid)).toBe("unknown");
    expect(judgeCard({ ...wellPaid, largeCompanyRegularJob: false })).toBe("met");
    expect(judgeCard({ ...wellPaid, largeCompanyRegularJob: true })).toBe("unmet");
  });
});

describe("training card: self-employed people", () => {
  const business: Answers = { ...selfEmployed, businessRegistered: true };
  const freelancer: Answers = { ...selfEmployed, businessRegistered: false };

  it("is unknown until income or sales are known", () => {
    expect(judgeCard(selfEmployed)).toBe("unknown");
    expect(judgeCard(freelancer)).toBe("unknown");
    expect(judgeCard({ ...business, businessPeriod: "atLeast1Year" })).toBe("unknown");
  });

  it("needs at least one year in business and yearly sales under 400,000,000 won", () => {
    const steady: Answers = { ...business, businessPeriod: "atLeast1Year" };
    expect(judgeCard({ ...steady, annualSales: { over: 0, upTo: 399_999_999 } })).toBe("met");
    expect(judgeCard({ ...steady, annualSales: { over: 399_999_999, upTo: null } })).toBe("unmet");
    expect(judgeCard({ ...business, businessPeriod: "under1Year" })).toBe("unmet");
  });

  it("limits unregistered freelancers to under 5,000,000 won a month", () => {
    expect(judgeCard({ ...freelancer, personalIncome: { over: 3_000_000, upTo: 4_999_999 } })).toBe("met");
    expect(judgeCard({ ...freelancer, personalIncome: { over: 4_999_999, upTo: null } })).toBe("unmet");
  });
});
