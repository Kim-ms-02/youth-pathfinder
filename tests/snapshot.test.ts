import { describe, expect, it } from "vitest";
import { LIMITS } from "../src/lib/agent/guard";
import { createState } from "../src/lib/agent/profile";
import { makeEnv, snapshot } from "../src/lib/agent/tools";

// Found in the second haiku rehearsal (2026-12-19): the question limit went up to 10, but Claude was still told
// "7 - questions asked", so every conversation finished after 7 questions.
describe("what Claude is told about the limits", () => {
  it("counts the questions and calls left from the guard limits", () => {
    const state = createState("housing", "세종에서 월세 살아요");
    state.counts.questions = 7;
    state.counts.calls = 9;
    const told = snapshot(state, makeEnv({ date: "2026-12-17", time: "12:00" }), null);
    expect(told.questionsLeft).toBe(LIMITS.questions - 7);
    expect(told.questionsLeft).toBe(3);
    expect(told.callsLeft).toBe(LIMITS.calls - 9);
  });
});
