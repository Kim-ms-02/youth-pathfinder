import { describe, expect, it } from "vitest";
import { checkQuestion } from "../src/lib/agent/guard";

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
