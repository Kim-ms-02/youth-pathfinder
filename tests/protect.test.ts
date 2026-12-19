import { describe, expect, it } from "vitest";
import { createRateLimiter } from "../src/lib/agent/guard";
import { createState, recordAnswer, validateState } from "../src/lib/agent/profile";

const TODAY = "2026-12-18";

describe("validateState", () => {
  const valid = () => {
    const state = createState("housing", "세종에서 월세 살아요");
    recordAnswer(state, "rentType", "monthly", "월세", TODAY);
    return JSON.parse(JSON.stringify(state));
  };

  it("accepts a state the server sent before", () => {
    expect(validateState(valid(), TODAY)).toEqual({ ok: true, state: valid() });
  });

  it("rejects values outside the allowed forms", () => {
    const state = valid();
    state.conditions.rentType.value = "castle";
    expect(validateState(state, TODAY)).toEqual({ ok: false, reason: "invalidCondition" });
  });

  it("rejects counts over the limits and counts that went down", () => {
    expect(validateState({ ...valid(), counts: { ...valid().counts, calls: 16 } }, TODAY)).toEqual({ ok: false, reason: "overLimit" });
    expect(validateState({ ...valid(), counts: { ...valid().counts, questions: 11 } }, TODAY)).toEqual({ ok: false, reason: "overLimit" });
    expect(validateState({ ...valid(), counts: { ...valid().counts, calls: -1 } }, TODAY)).toEqual({ ok: false, reason: "badShape" });
  });

  it("rejects long texts and unknown purposes", () => {
    expect(validateState({ ...valid(), texts: ["가".repeat(1001)] }, TODAY)).toEqual({ ok: false, reason: "badShape" });
    expect(validateState({ ...valid(), purpose: "culture" }, TODAY)).toEqual({ ok: false, reason: "badShape" });
    expect(validateState(null, TODAY)).toEqual({ ok: false, reason: "badShape" });
  });
});

describe("createRateLimiter", () => {
  const hour = 60 * 60 * 1000;

  it("lets one address start a few conversations an hour", () => {
    const limiter = createRateLimiter({ conversationsPerHour: 2, callsPerDay: 100 });
    expect([0, 1, 2].map((minute) => limiter.startConversation("1.1.1.1", minute * 60_000))).toEqual([true, true, false]);
    expect(limiter.startConversation("2.2.2.2", 0)).toBe(true);
    expect(limiter.startConversation("1.1.1.1", hour + 1)).toBe(true);
  });

  it("stops every call once the day's total is used, and starts again the next day in Korean time", () => {
    const limiter = createRateLimiter({ conversationsPerHour: 10, callsPerDay: 3 });
    const noonKst = Date.parse("2026-12-18T03:00:00Z");
    expect(limiter.canCall(noonKst)).toBe(true);
    limiter.addCalls(3, noonKst);
    expect(limiter.canCall(noonKst)).toBe(false);
    expect(limiter.canCall(Date.parse("2026-12-18T15:00:00Z"))).toBe(true);
  });

  // A signed old state can be sent again and again, each time calling Claude, so the per-conversation limit
  // alone does not bound one address. Every Claude call (start and step) counts toward an hourly limit per address.
  it("stops one address after its Claude calls for the hour, and lets it go on an hour later", () => {
    const limiter = createRateLimiter({ conversationsPerHour: 10, callsPerDay: 100, callsPerHourPerAddress: 3 });
    expect(limiter.canCallFrom("1.1.1.1", 0)).toBe(true);
    limiter.addCalls(2, 0, "1.1.1.1");
    expect(limiter.canCallFrom("1.1.1.1", 60_000)).toBe(true);
    limiter.addCalls(1, 60_000, "1.1.1.1");
    expect(limiter.canCallFrom("1.1.1.1", 120_000)).toBe(false);
    expect(limiter.canCallFrom("2.2.2.2", 120_000)).toBe(true);
    expect(limiter.canCallFrom("1.1.1.1", hour + 1)).toBe(true);
  });

  it("counts calls toward the day's total as before", () => {
    const limiter = createRateLimiter({ conversationsPerHour: 10, callsPerDay: 2, callsPerHourPerAddress: 60 });
    limiter.addCalls(2, 0, "1.1.1.1");
    expect(limiter.canCall(0)).toBe(false);
  });
});
