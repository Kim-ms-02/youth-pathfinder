// Runs one made-up person through the agent from start to finish, answering from their hidden answers.
// Usage: node --env-file=.env.local scripts/simUser.ts H01
// scripts/evaluate.ts runs every person through runPersona.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { ageOn, type BirthRange } from "../src/lib/policy/age.ts";
import type { IncomeRange } from "../src/lib/policy/eligibility.ts";
import { createModelCall, DEFAULT_MODEL } from "../src/lib/agent/claude.ts";
import { runStep, type LogEntry, type ModelCall, type StepEvent, type StepOutput } from "../src/lib/agent/loop.ts";
import { createState, rangeLabel, type AgentState, type Chip, type Purpose } from "../src/lib/agent/profile.ts";
import type { ExpectedExtraction } from "../src/lib/score.ts";

export interface Persona {
  id: string;
  expectedExtraction: ExpectedExtraction;
  purpose: Purpose;
  input: string;
  hiddenAnswers: Record<string, unknown>;
  dontKnow: string[];
  expected: Record<string, { status: string | null }>;
}

const contains = (outer: IncomeRange, inner: IncomeRange) =>
  inner.over >= outer.over && (outer.upTo === null || (inner.upTo !== null && inner.upTo <= outer.upTo));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Picks the chip the person would pick. Falls back to the hidden value when no chip holds it whole.
function pickChip(key: string, hidden: unknown, chips: Chip[]): { value: unknown; label: string; exact: boolean } {
  const [type = ""] = key.split(".");
  const match = chips.find(({ value }) => {
    if (same(value, hidden)) return true;
    if (type === "householdIncome") {
      const chip = value as { size: number; monthly: IncomeRange };
      const own = hidden as { size: number; monthly: IncomeRange };
      return chip.size === own.size && contains(chip.monthly, own.monthly);
    }
    if (key === "inactivePeriod") {
      const chip = value as { from: number; to: number | null };
      const own = hidden as { from: number; to: number | null };
      return own.from >= chip.from && (chip.to === null || (own.to !== null && own.to <= chip.to));
    }
    const range = value as IncomeRange;
    return typeof range === "object" && range !== null && "over" in range && contains(range, hidden as IncomeRange);
  });
  if (match) return { ...match, exact: true };
  const isRange = typeof hidden === "object" && hidden !== null && "over" in hidden;
  return { value: hidden, label: isRange ? rangeLabel(hidden as IncomeRange) : JSON.stringify(hidden), exact: false };
}

function answer(persona: Persona, output: Extract<StepOutput, { kind: "question" }>, today: string) {
  const { key } = output;
  const hidden = persona.hiddenAnswers[key === "birthDate" ? "birth" : key];
  if (hidden === undefined || persona.dontKnow.includes(key)) return { event: { kind: "unknown", key } as StepEvent };
  if (key === "birth") {
    const age = ageOn((hidden as BirthRange).earliest, today);
    return { event: { kind: "answer", key, value: age, label: `만 ${age}세` } as StepEvent };
  }
  if (key === "birthDate") {
    const date = (hidden as BirthRange).earliest;
    return { event: { kind: "answer", key, value: date, label: date } as StepEvent };
  }
  if (output.input !== "chips") return { event: { kind: "answer", key, value: hidden, label: JSON.stringify(hidden) } as StepEvent };
  const picked = pickChip(key, hidden, output.chips);
  return {
    event: { kind: "answer", key, value: picked.value, label: picked.label } as StepEvent,
    note: picked.exact ? undefined : "칩에 맞는 답이 없어 숨긴 값 그대로 답함",
  };
}

export interface PersonaRun {
  output: Exclude<StepOutput, { kind: "question" }>;
  state: AgentState;
  seconds: number;
  /** For each question, the conditions already known when it was asked. */
  asks: { key: string; known: string[] }[];
  notes: string[];
  log: (LogEntry & { step: number })[];
}

export async function runPersona(persona: Persona, today: string, modelCall: ModelCall, print = false): Promise<PersonaRun> {
  const now = { date: today, time: "12:00" };
  const state = createState(persona.purpose, persona.input);
  const log: (LogEntry & { step: number })[] = [];
  const notes: string[] = [];
  const asks: { key: string; known: string[] }[] = [];
  const started = performance.now();
  let event: StepEvent = { kind: "start" };
  let output: StepOutput;
  for (let step = 1; ; step += 1) {
    ({ output } = await runStep(state, event, { model: modelCall, now, log: (entry) => log.push({ ...entry, step }) }));
    if (output.kind !== "question") break;
    asks.push({ key: output.key, known: Object.keys(state.conditions) });
    const reply = answer(persona, output, today);
    if (reply.note) notes.push(`${output.key}: ${reply.note}`);
    const said = reply.event.kind === "answer" ? reply.event.label : "모르겠어요";
    if (print) console.log(`질문 ${state.counts.questions}: ${output.text} [${output.key}] → ${said} (후보 ${output.remaining}개)`);
    event = reply.event;
  }
  return { output, state, seconds: (performance.now() - started) / 1000, asks, notes, log };
}

if (import.meta.main) {
const id = process.argv[2];
const fixture = JSON.parse(readFileSync("tests/fixtures/personas.json", "utf8")) as { today: string; personas: Persona[] };
const persona = fixture.personas.find((candidate) => candidate.id === id);
if (!persona) {
  console.error(`가상 인물을 찾을 수 없어요: ${id ?? "(번호 없음)"}. 예: npm run sim -- H01`);
  process.exit(1);
}
const model = process.env.AGENT_MODEL || DEFAULT_MODEL;
const { output, state, seconds, notes, log } = await runPersona(persona, fixture.today, createModelCall(model), true);

const labels: Record<string, string> = { likely: "받을 가능성 높음", check: "확인 필요", notEligible: "해당 없음" };
const rows = output.result.policies.map((policy) => {
  const expected = persona.expected[policy.id]?.status ?? null;
  return {
    정책: policy.name,
    판정: `${labels[policy.status]}${policy.exceptFor.length ? "(단, 아래 대상이면 가능)" : ""}`,
    정답: expected ? labels[expected] : "(없음)",
    같음: expected === null ? "" : expected === policy.status ? "O" : "X",
  };
});
const record = {
  persona: persona.id, model, ranAt: new Date().toISOString(), today: fixture.today, seconds, outcome: output.kind,
  message: output.kind === "failed" ? output.message : null, counts: state.counts, usage: state.usage,
  conditions: state.conditions, unknown: state.unknown, questions: state.questions, notes, log, result: output.result,
};
mkdirSync("runs/sim", { recursive: true });
const file = `runs/sim/${persona.id}-${record.ranAt.replace(/[:.]/g, "-")}.json`;
writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);

if (output.kind === "failed") console.log(`판단 실패: ${output.message}`);
const scored = rows.filter((row) => row.같음 !== "");
// Until the answer file is in, code verdicts are not shown, so they cannot shape the answers.
if (scored.length === rows.length) console.table(rows);
else console.log(`정답이 다 채워지지 않아 판정 표는 숨겼어요 (정답 ${scored.length}/${rows.length}칸). 기록 파일에만 있어요.`);
if (scored.length) console.log(`정답과 같은 칸: ${scored.filter((row) => row.같음 === "O").length}/${scored.length}`);
const { usage, counts } = state;
console.log(
  `모델 ${model} · 질문 ${counts.questions}개 · 호출 ${counts.calls}번 · 입력 ${usage.inputTokens}(캐시 읽기 ${usage.cacheReadTokens}, 쓰기 ${usage.cacheWriteTokens}) · 출력 ${usage.outputTokens} 토큰 · $${usage.costUsd.toFixed(4)} · ${seconds.toFixed(1)}초`,
);
console.log(`막힌 질문 ${JSON.stringify(counts.blocked)} · 코드가 대신 고른 질문 ${counts.codeChosenQuestions} · 버린 조건 ${counts.droppedConditions} · 바꾼 분류 ${counts.changedClassifications}${notes.length ? ` · ${notes.join("; ")}` : ""}`);
console.log(`기록: ${file}`);
}
