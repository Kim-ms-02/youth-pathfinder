import { describe, expect, it } from "vitest";
import { checkAsk, checkQuestion, signState, verifyState } from "../src/lib/agent/guard";

// The browser carries the conversation state, so the server signs what it sent and checks it comes back unchanged.
// Found on 2026-12-19: lowering counts.calls from 2 to 0 was accepted, which let one conversation call Claude forever.
describe("signState and verifyState", () => {
  const SECRET = "test-secret-0123456789abcdef";
  const state = { purpose: "housing", counts: { calls: 2, questions: 1 }, conditions: { rentType: { value: "monthly" } } };

  it("accepts the state exactly as it was signed", () => {
    const signature = signState(state, SECRET);
    expect(verifyState(JSON.parse(JSON.stringify(state)), signature, SECRET)).toBe(true);
  });

  it("refuses a state whose call count was lowered", () => {
    const signature = signState(state, SECRET);
    const lowered = { ...state, counts: { ...state.counts, calls: 0 } };
    expect(verifyState(lowered, signature, SECRET)).toBe(false);
  });

  it("refuses a missing or foreign signature", () => {
    expect(verifyState(state, undefined, SECRET)).toBe(false);
    expect(verifyState(state, "abc", SECRET)).toBe(false);
    expect(verifyState(state, signState(state, "another-secret-0123456789"), SECRET)).toBe(false);
  });

  it("refuses to sign without a secret long enough to guess at", () => {
    expect(() => signState(state, "")).toThrow();
    expect(() => signState(state, "short")).toThrow();
  });
});

describe("checkQuestion: deposit insurance", () => {
  it.each(["jeonse", "semiJeonse"] as const)("allows the question when the rent type is %s", (rentType) => {
    expect(checkQuestion("depositInsured", { rentType })).toEqual({ allowed: true });
  });

  it.each(["monthly", "dormitory", "none"] as const)("blocks the question when the rent type is %s", (rentType) => {
    expect(checkQuestion("depositInsured", { rentType })).toEqual({ allowed: false, reason: "noJeonseDeposit" });
  });

  it("blocks the question until the rent type is known", () => {
    expect(checkQuestion("depositInsured", {})).toEqual({ allowed: false, reason: "rentTypeUnknown" });
  });
});

describe("checkQuestion: sensitive status", () => {
  it("never lets the agent ask first", () => {
    expect(checkQuestion("sensitiveStatus", { rentType: "jeonse" })).toEqual({ allowed: false, reason: "sensitive" });
  });
});

describe("checkQuestion: pay and business details", () => {
  const selfEmployedOnly = ["businessRegistered", "businessPeriod", "annualSales"];
  const all = ["largeCompanyRegularJob", ...selfEmployedOnly];

  it("asks employees only about their employer", () => {
    expect(checkQuestion("largeCompanyRegularJob", { jobStatus: "over30Hours" })).toEqual({ allowed: true });
    for (const type of selfEmployedOnly) {
      expect(checkQuestion(type, { jobStatus: "over30Hours" })).toEqual({ allowed: false, reason: "notSelfEmployed" });
    }
  });

  it("asks self-employed people only about their business", () => {
    for (const type of selfEmployedOnly) {
      expect(checkQuestion(type, { jobStatus: "selfEmployed" })).toEqual({ allowed: true });
    }
    expect(checkQuestion("largeCompanyRegularJob", { jobStatus: "selfEmployed" })).toEqual({ allowed: false, reason: "notEmployee" });
  });

  it.each(all)("blocks %s for job seekers, students without a job and part-time workers", (type) => {
    for (const jobStatus of ["unemployed", "under30Hours"] as const) {
      expect(checkQuestion(type, { jobStatus }).allowed).toBe(false);
    }
  });

  it.each(all)("blocks %s until the job status is known", (type) => {
    expect(checkQuestion(type, {})).toEqual({ allowed: false, reason: "jobStatusUnknown" });
  });
});

describe("checkQuestion: other conditions", () => {
  it("allows the move-in registration question whatever the rent type is", () => {
    expect(checkQuestion("registeredAtResidence", {})).toEqual({ allowed: true });
    expect(checkQuestion("registeredAtResidence", { rentType: "monthly" })).toEqual({ allowed: true });
  });
});

describe("checkAsk", () => {
  const ranked = ["rentType", "homeless.self", "depositInsured", "householdIncome.own"];
  const base = { known: {}, alreadyKnown: [] as string[], unknown: [] as string[], ranked, questionsAsked: 0 };

  it("allows a ranked condition that is still open", () => {
    expect(checkAsk("rentType", "지금 사는 집은 어떤 계약인가요?", base)).toEqual({ allowed: true });
  });

  it("blocks conditions already known or answered with 'I don't know'", () => {
    expect(checkAsk("rentType", "계약 종류는요?", { ...base, alreadyKnown: ["rentType"] })).toEqual({ allowed: false, reason: "alreadyKnown" });
    expect(checkAsk("rentType", "계약 종류는요?", { ...base, unknown: ["rentType"] })).toEqual({ allowed: false, reason: "saidUnknown" });
  });

  it("blocks conditions that would not change any remaining policy", () => {
    expect(checkAsk("maritalStatus", "결혼하셨나요?", base)).toEqual({ allowed: false, reason: "doesNotSplit" });
  });

  it("blocks questions about resident numbers, accounts or exact income", () => {
    for (const text of ["주민등록번호 앞자리를 알려 주세요", "계좌번호를 알려 주세요", "월 소득이 정확히 얼마인가요?", "연봉을 정확하게 적어 주세요"]) {
      expect(checkAsk("householdIncome.own", text, base)).toEqual({ allowed: false, reason: "forbidden" });
    }
  });

  it("allows asking for an exact birthday, which is not money", () => {
    expect(checkAsk("rentType", "정확한 생년월일을 알려 주세요", base)).toEqual({ allowed: true });
  });

  it("keeps the old rules for sensitive groups and questions for some people only", () => {
    expect(checkAsk("sensitiveStatus", "차상위 가구인가요?", base)).toEqual({ allowed: false, reason: "sensitive" });
    expect(checkAsk("depositInsured", "보증보험에 가입했나요?", base)).toEqual({ allowed: false, reason: "rentTypeUnknown" });
  });

  it("stops at seven questions", () => {
    expect(checkAsk("rentType", "계약 종류는요?", { ...base, questionsAsked: 7 })).toEqual({ allowed: false, reason: "questionLimit" });
  });
});
