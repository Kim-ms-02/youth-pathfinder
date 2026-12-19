import { describe, expect, it } from "vitest";
import { LIMITS, checkAsk, checkQuestion, signState, verifyState } from "../src/lib/agent/guard";
import { KEY_LABELS, defaultQuestion } from "../src/lib/agent/profile";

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

  // Found by a separate review on 2026-12-19: only the condition key was checked, so Claude could ask about a
  // sensitive status under another key. Sensitive statuses are recorded only when the person says them first.
  it.each([
    "보호종료 아동이신가요?", "자립준비청년에 해당하시나요?", "보육원에서 자라셨나요?", "아동 보호시설 출신인가요?",
    "아동양육시설에서 지내셨나요?", "탈북하신 분인가요?", "북한이탈주민이신가요?", "장애가 있으신가요?",
    "앓고 계신 질병이 있나요?", "기초생활수급자이신가요?", "기초 생활 보장을 받고 계신가요?", "차상위 계층인가요?",
    "한부모 가정이신가요?",
  ])("blocks a question that names a sensitive status: %s", (text) => {
    expect(checkAsk("rentType", text, base)).toEqual({ allowed: false, reason: "sensitive" });
  });

  // "수급" and "시설" alone are too wide: they also appear in ordinary questions.
  it.each(["실업급여 수급 중이신가요?", "기숙사나 시설 정보를 알려 주세요"])("lets an ordinary question through: %s", (text) => {
    expect(checkAsk("rentType", text, base)).toEqual({ allowed: true });
  });

  it("lets the code's own question wording through", () => {
    for (const key of Object.keys(KEY_LABELS).filter((name) => name !== "sensitiveStatus")) {
      expect(checkAsk("rentType", defaultQuestion(key), base)).toEqual({ allowed: true });
    }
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

  // Raised from 7 after the haiku rehearsal (2026-12-19): housing has too many conditions to reach income and assets in 7.
  it("stops at ten questions", () => {
    expect(LIMITS.questions).toBe(10);
    expect(checkAsk("rentType", "계약 종류는요?", { ...base, questionsAsked: 9 })).toEqual({ allowed: true });
    expect(checkAsk("rentType", "계약 종류는요?", { ...base, questionsAsked: 10 })).toEqual({ allowed: false, reason: "questionLimit" });
  });

  // One call reads the free text and one writes the result; chip answers are recorded by code.
  // Ten questions then need 12 calls, which leaves 3 of 15 for blocked questions and a broken reply asked again.
  it("leaves room in the call limit for ten questions", () => {
    expect(LIMITS.calls - (LIMITS.questions + 2)).toBeGreaterThanOrEqual(3);
  });
});
