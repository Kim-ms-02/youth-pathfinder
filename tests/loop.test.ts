import { describe, expect, it } from "vitest";
import { LIMIT_NOTICE, runStep, type ModelCall, type StepEvent } from "../src/lib/agent/loop";
import { createState, type AgentState } from "../src/lib/agent/profile";

const NOW = { date: "2026-12-17", time: "12:00" };

// A fake Claude that answers with the given tool calls, one per request.
function fakeModel(calls: { name: string; input: unknown }[]): ModelCall & { requests: number } {
  const model = async () => {
    model.requests += 1;
    const next = calls.shift();
    if (!next) throw new Error("No more fake calls");
    return {
      content: [{ type: "tool_use" as const, id: `t${model.requests}`, name: next.name, input: next.input }],
      usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.001 },
    };
  };
  model.requests = 0;
  return model;
}

const step = (state: AgentState, event: StepEvent, model: ModelCall) => runStep(state, event, { model, now: NOW });

describe("runStep", () => {
  it("records conditions from the first message, then asks a ranked question", async () => {
    const state = createState("housing", "세종에서 월세 살아요. 스물두 살이에요.");
    const model = fakeModel([
      { name: "record_conditions", input: { conditions: [
        { key: "rentType", value: "monthly", quote: "월세 살아요" },
        { key: "livingRegion", value: "세종", quote: "세종에서" },
        { key: "age", value: 22, quote: "스물두 살" },
      ] } },
      { name: "ask_user", input: { key: "homeless.self", question: "본인 명의의 집이 있나요?", reason: "가장 많이 가름" } },
    ]);
    const { output } = await step(state, { kind: "start" }, model);
    expect(output.kind).toBe("question");
    if (output.kind !== "question") return;
    expect(output.key).toBe("homeless.self");
    expect(output.chips.map(({ label }) => label)).toEqual(["예, 본인 명의 집이 있어요", "아니요, 본인 명의 집이 없어요"]);
    expect(state.counts).toMatchObject({ calls: 2, questions: 1, codeChosenQuestions: 0 });
    expect(state.status).toBe("waiting");
  });

  // Reported on 2026-12-19: "아니요" to "본인 명의로 된 집을 가지고 계신가요?" was stored as "owns a home".
  it("shows the code's own wording for yes or no questions, so the chips match whatever Claude wrote", async () => {
    const state = createState("housing", "주소지가 다른 대학생이에요.");
    const asked = await step(state, { kind: "start" }, fakeModel([
      { name: "ask_user", input: { key: "homeless.self", question: "본인 명의로 된 집을 가지고 계신가요?", reason: "r" } },
    ]));
    expect(asked.output.kind).toBe("question");
    if (asked.output.kind !== "question") return;
    expect(asked.output.text).toBe("본인 명의로 된 집이 있나요?");
    const no = asked.output.chips.find(({ label }) => label.startsWith("아니요"));
    await step(state, { kind: "answer", key: "homeless.self", value: no?.value, label: no?.label ?? "" },
      fakeModel([{ name: "finish", input: { summary: "끝", explanations: [], order: [] } }]));
    expect(state.conditions["homeless.self"]?.value).toBe(true);
    expect(state.conditions["homeless.household"]).toBeUndefined();
  });

  it("records a chip answer without asking Claude to read it", async () => {
    const state = createState("housing", "월세 지원 되나요?");
    await step(state, { kind: "start" }, fakeModel([{ name: "ask_user", input: { key: "rentType", question: "어떤 계약인가요?", reason: "r" } }]));
    const model = fakeModel([{ name: "finish", input: { summary: "끝", explanations: [], order: [] } }]);
    await step(state, { kind: "answer", key: "rentType", value: "monthly", label: "월세" }, model);
    expect(state.conditions["rentType"]).toEqual({ value: "monthly", quote: "월세", source: "answer" });
    expect(state.questions[0]?.answer).toBe("월세");
    expect(model.requests).toBe(1);
  });

  it("blocks a question the guard refuses and counts it by kind", async () => {
    const state = createState("housing", "월세 지원 되나요?");
    const model = fakeModel([
      { name: "ask_user", input: { key: "sensitiveStatus", question: "차상위 가구인가요?", reason: "r" } },
      { name: "ask_user", input: { key: "rentType", question: "어떤 계약인가요?", reason: "r" } },
    ]);
    const { output } = await step(state, { kind: "start" }, model);
    expect(output.kind === "question" && output.key).toBe("rentType");
    expect(state.counts.blocked).toEqual({ sensitive: 1 });
    expect(state.counts.questions).toBe(1);
  });

  it("asks the top ranked condition itself after two blocked questions in a row", async () => {
    const state = createState("housing", "월세 지원 되나요?");
    const model = fakeModel([
      { name: "ask_user", input: { key: "sensitiveStatus", question: "차상위인가요?", reason: "r" } },
      { name: "ask_user", input: { key: "householdIncome.own", question: "월급이 정확히 얼마인가요?", reason: "r" } },
    ]);
    const { output } = await step(state, { kind: "start" }, model);
    expect(output.kind).toBe("question");
    expect(model.requests).toBe(2);
    expect(state.counts.blocked).toEqual({ sensitive: 1, forbidden: 1 });
    expect(state.counts.codeChosenQuestions).toBe(1);
    expect(state.counts.questions).toBe(1);
  });

  it("keeps code classifications, drops unknown policies and links from the result", async () => {
    const state = createState("housing", "월세 지원 되나요?");
    const model = fakeModel([{ name: "finish", input: {
      summary: "https://example.com 에서 보세요",
      explanations: [{ id: "161300000099", text: "월세 지원은 https://fake.go.kr 에서" }, { id: "000", text: "없는 정책" }],
      order: [{ id: "000", reason: "x" }, { id: "161300000099", reason: "먼저" }],
    } }]);
    const { output } = await step(state, { kind: "finishNow" }, model);
    expect(output.kind).toBe("result");
    if (output.kind !== "result") return;
    const { result } = output;
    expect(result.summary).not.toContain("http");
    expect(result.policies.map(({ id }) => id)).not.toContain("000");
    const rent = result.policies.find(({ id }) => id === "161300000099");
    expect(rent?.explanation).not.toContain("http");
    expect(rent?.status).toBe("check");
    // The rent support window closed in May, so there is no apply-now button.
    expect(rent?.applyNowUrl).toBeNull();
  });

  it("finishes with code results alone when the call limit is reached", async () => {
    const state = createState("housing", "월세 지원 되나요?");
    state.counts.calls = 15;
    const model = fakeModel([]);
    const { output } = await step(state, { kind: "start" }, model);
    expect(model.requests).toBe(0);
    expect(output.kind).toBe("result");
    expect(state.status).toBe("done");
    // Found on 2026-12-19: the screen showed no word about why it stopped.
    if (output.kind === "result") expect(output.result.notice).toBe(LIMIT_NOTICE);
  });

  it("says nothing extra when Claude finishes on its own", async () => {
    const state = createState("housing", "월세 지원 되나요?");
    const { output } = await step(state, { kind: "start" }, fakeModel([
      { name: "finish", input: { summary: "끝", explanations: [], order: [] } },
    ]));
    if (output.kind === "result") expect(output.result.notice).toBeNull();
  });

  it("retries once when Claude answers without a tool, then fails in plain words", async () => {
    const state = createState("housing", "월세 지원 되나요?");
    const model: ModelCall = async () => ({
      content: [{ type: "text", text: "음..." }],
      usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
    });
    const { output } = await step(state, { kind: "start" }, model);
    expect(output.kind).toBe("failed");
    expect(state.counts.calls).toBe(2);
    if (output.kind === "failed") expect(output.result.policies.length).toBe(9);
  });

  it("leaves the last call for finish", async () => {
    const state = createState("housing", "월세 지원 되나요?");
    state.counts.calls = 14;
    const model = fakeModel([{ name: "ask_user", input: { key: "rentType", question: "계약은요?", reason: "r" } }]);
    const { output } = await step(state, { kind: "start" }, model);
    expect(output.kind).toBe("result");
    expect(state.counts.calls).toBe(15);
  });
});
