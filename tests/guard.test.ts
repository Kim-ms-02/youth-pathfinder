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

describe("checkQuestion: other conditions", () => {
  it("allows the move-in registration question whatever the rent type is", () => {
    expect(checkQuestion("registeredAtResidence", {})).toEqual({ allowed: true });
    expect(checkQuestion("registeredAtResidence", { rentType: "monthly" })).toEqual({ allowed: true });
  });
});
