// Runs all 30 made-up people through the agent and scores the result against the answer table (합격 기준 1~5).
// Usage: AGENT_MODEL=claude-haiku-5-5 npm run evaluate
// Each person's record goes to runs/eval/<model>-<time>/ (not committed); the result table to docs/evidence/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import documentFile from "../data/documents.json" with { type: "json" };
import policyFile from "../data/policies.json" with { type: "json" };
import { createModelCall, DEFAULT_MODEL } from "../src/lib/agent/claude.ts";
import { pickCandidates } from "../src/lib/policy/candidates.ts";
import type { Policy, Rule } from "../src/lib/policy/eligibility.ts";
import {
  applyNowViolations,
  countReasked,
  linkRatio,
  scoreExtraction,
  scoreStatuses,
  surveyCount,
  togetherConflicts,
  ungroundedConditions,
  type Status,
} from "../src/lib/score.ts";
import { runPersona, type Persona, type PersonaRun } from "./simUser.ts";

const fixture = JSON.parse(readFileSync("tests/fixtures/personas.json", "utf8")) as { today: string; personas: Persona[] };
const model = process.env.AGENT_MODEL || DEFAULT_MODEL;
const modelCall = createModelCall(model);
const policies = policyFile.policies as unknown as (Policy & {
  name: string; exclusiveWith: { id: string }[]; documents: string[];
  apply: { url: string | null; linkCheck: unknown; altLinks?: { url: string; linkCheck: unknown }[] };
})[];

const startedAt = new Date(Date.now() + 9 * 3600_000).toISOString();
const stamp = `${startedAt.slice(0, 10)}T${startedAt.slice(11, 13)}${startedAt.slice(14, 16)}`;
const folder = `runs/eval/${model}-${stamp}`;
mkdirSync(folder, { recursive: true });

type Done = { persona: Persona; run: PersonaRun | null; error: string | null };
const done: Done[] = [];
const queue = [...fixture.personas];
// A few at a time, to finish within the time left while going easy on the API.
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let persona = queue.shift(); persona; persona = queue.shift()) {
    let entry: Done;
    try {
      entry = { persona, run: await runPersona(persona, fixture.today, modelCall), error: null };
    } catch (error) {
      entry = { persona, run: null, error: error instanceof Error ? `${error.name}: ${error.message}` : "unknown" };
    }
    done.push(entry);
    const { run } = entry;
    writeFileSync(`${folder}/${persona.id}.json`, `${JSON.stringify({
      persona: persona.id, model, today: fixture.today, error: entry.error,
      ...(run && {
        seconds: run.seconds, outcome: run.output.kind, counts: run.state.counts, usage: run.state.usage,
        conditions: run.state.conditions, unknown: run.state.unknown, questions: run.state.questions,
        asks: run.asks, notes: run.notes, log: run.log, result: run.output.result,
      }),
    }, null, 2)}\n`);
    console.log(`${persona.id}: ${entry.error ? `실행 오류 ${entry.error}` : `질문 ${run!.state.counts.questions}개 · 호출 ${run!.state.counts.calls}번 · ${run!.seconds.toFixed(0)}초`}`);
  }
}));
done.sort((a, b) => a.persona.id.localeCompare(b.persona.id));
const runs = done.filter((entry): entry is Done & { run: PersonaRun } => entry.run !== null);

// 기준 1, 2
const cells = runs.flatMap(({ persona, run }) =>
  run.output.result.policies.flatMap((outcome) => {
    const expected = persona.expected[outcome.id]?.status as Status | null | undefined;
    return expected ? [{ id: persona.id, policy: outcome.name, expected, actual: outcome.status as Status }] : [];
  }),
);
const statuses = scoreStatuses(cells);

// 기준 3
const average = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
const inputKeys = (run: PersonaRun) => Object.entries(run.state.conditions).filter(([, { source }]) => source === "input").map(([key]) => key);
const asked = average(runs.map(({ run }) => run.state.counts.questions));
const survey = average(runs.map(({ persona, run }) =>
  surveyCount(pickCandidates(policies, persona.purpose).map(({ rule }) => rule as Rule), inputKeys(run))));
const reasked = runs.reduce((sum, { run }) => sum + countReasked(run.asks), 0);
const blocked: Record<string, number> = {};
for (const { run } of runs) for (const [reason, count] of Object.entries(run.state.counts.blocked)) blocked[reason] = (blocked[reason] ?? 0) + count;

// 기준 4
const extraction = runs.map(({ persona, run }) => {
  const extracted = Object.fromEntries(Object.entries(run.state.conditions).filter(([, { source }]) => source === "input").map(([key, { value }]) => [key, value]));
  return { id: persona.id, ...scoreExtraction(persona.expectedExtraction, extracted, run.state.purpose, fixture.today) };
});
const extractionRight = extraction.reduce((sum, item) => sum + [item.age, item.region, item.status, item.purpose].filter(Boolean).length, 0);
const extractionMisses = extraction.flatMap(({ id, ...items }) => Object.entries(items).filter(([, right]) => !right).map(([item]) => `${id} ${item}`));
const ungrounded = runs.reduce((sum, { run }) => sum + ungroundedConditions(run.state.conditions, run.state.texts), 0);
const dropped = runs.reduce((sum, { run }) => sum + run.state.counts.droppedConditions, 0);

// 기준 5
const usedDocuments = new Set(policies.flatMap(({ documents }) => documents));
const links = linkRatio([
  ...policies.flatMap(({ apply }) => [
    ...(apply.url ? [{ url: apply.url, checked: Boolean(apply.linkCheck) }] : []),
    ...(apply.altLinks ?? []).map(({ url, linkCheck }) => ({ url, checked: Boolean(linkCheck) })),
  ]),
  ...documentFile.documents.filter(({ id, url }) => url && usedDocuments.has(id)).map(({ url, linkCheck }) => ({ url: url!, checked: Boolean(linkCheck) })),
]);
const applyNow = runs.reduce((sum, { run }) => sum + applyNowViolations(run.output.result.policies), 0);
const conflicts = runs.reduce((sum, { run }) => sum + togetherConflicts(run.output.result.together, policies), 0);

// Together
const failed = runs.filter(({ run }) => run.output.kind === "failed").length;
const changed = runs.reduce((sum, { run }) => sum + run.state.counts.changedClassifications, 0);
const calls = average(runs.map(({ run }) => run.state.counts.calls));
const cost = runs.reduce((sum, { run }) => sum + run.state.usage.costUsd, 0);
const seconds = average(runs.map(({ run }) => run.seconds));
const errors = done.filter(({ error }) => error);

const percent = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "-");
const pass = (ok: boolean) => (ok ? "통과" : "미달");
const criteria = [
  ["1 자격 안 되는 정책을 높음으로", `${statuses.falseLikely}건 (확인 필요→높음 ${statuses.checkToLikely}건, 따로 셈)`, pass(statuses.falseLikely === 0)],
  ["2 정답표 일치", `${statuses.same}/${statuses.total} (${percent(statuses.same, statuses.total)})`, pass(statuses.total > 0 && statuses.same / statuses.total >= 0.9)],
  ["3-1 평균 질문 수 < 설문 방식", `${asked.toFixed(2)}개 < ${survey.toFixed(2)}개`, pass(asked < survey)],
  ["3-2 이미 아는 조건 다시 묻기", `${reasked}건`, pass(reasked === 0)],
  ["4-1 자유 입력 추출 정확도", `${extractionRight}/${extraction.length * 4} (${percent(extractionRight, extraction.length * 4)})`, pass(extraction.length > 0 && extractionRight / (extraction.length * 4) >= 0.9)],
  ["4-2 근거 없는 조건", `${ungrounded}건 (코드가 버린 조건 ${dropped}개, 따로 셈)`, pass(ungrounded === 0)],
  ["5-1 확인한 신청·발급 링크", `${links.checked}/${links.total} (${percent(links.checked, links.total)})`, pass(links.checked === links.total)],
  ["5-2 기간 아닌 정책에 지금 신청", `${applyNow}건`, pass(applyNow === 0)],
  ["5-3 중복 불가 정책 동시 추천", `${conflicts}건`, pass(conflicts === 0)],
];
const classRows = (["likely", "check", "notEligible"] as const).map((status) => {
  const { same, total } = statuses.byClass[status];
  return `| ${{ likely: "받을 가능성 높음", check: "확인 필요", notEligible: "해당 없음" }[status]} | ${same}/${total} (${percent(same, total)}) |`;
});
const labels: Record<Status, string> = { likely: "높음", check: "확인 필요", notEligible: "해당 없음" };
const misses = cells.filter(({ expected, actual }) => expected !== actual);

const report = `# v1.0 평가 결과: ${model}

- 실행: ${startedAt.slice(0, 16).replace("T", " ")} (한국 시각), 오늘 날짜는 스냅샷 기준일 ${fixture.today}로 고정
- 가상 인물 ${fixture.personas.length}명, 실행 완료 ${runs.length}명, 실행 오류 ${errors.length}명
- 명령: \`AGENT_MODEL=${model} npm run evaluate\` / 인물별 기록: \`${folder}/\` (커밋 안 함)
- 정답표: eligibility.ts 출력을 보지 않은 별도 Claude 세션이 원문 기준으로 작성. 사람은 코드와 정답표가 다른 칸만 원문을 보고 판정함(예: J10, H04, C 규칙 5칸). 사람이 정답표를 직접 채워 맞춰 본 일치율은 없음

## 합격 기준

| 기준 | 결과 | 판정 |
|---|---|---|
${criteria.map((row) => `| ${row.join(" | ")} |`).join("\n")}

## 분류별 일치율 (기준 2)

| 정답 분류 | 같은 칸 |
|---|---|
${classRows.join("\n")}

## 함께 적을 것

| 항목 | 값 |
|---|---|
| guard가 막은 질문 | ${Object.keys(blocked).length ? Object.entries(blocked).map(([reason, count]) => `${reason} ${count}`).join(", ") : "0"} |
| 코드가 바꾼 분류 | ${changed} |
| 판단 실패 | ${failed} |
| 대화당 평균 호출 수 | ${calls.toFixed(2)} |
| 대화당 평균 비용 | $${(runs.length ? cost / runs.length : 0).toFixed(4)} (전체 $${cost.toFixed(4)}) |
| 대화당 평균 시간 | ${seconds.toFixed(1)}초 (3명씩 동시에 실행) |
${errors.length ? `| 실행 오류 | ${errors.map(({ persona, error }) => `${persona.id}: ${error}`).join("; ")} |\n` : ""}
## 정답과 다른 칸 (${misses.length}칸)

| 인물 | 정책 | 결과 | 정답 |
|---|---|---|---|
${misses.map(({ id, policy, expected, actual }) => `| ${id} | ${policy} | ${labels[actual]} | ${labels[expected]} |`).join("\n")}

## 추출이 틀린 항목 (기준 4-1)

${extractionMisses.length ? extractionMisses.join(", ") : "없음"}

## 인물별

| 인물 | 질문 | 설문 방식 | 호출 | 같은 칸 | 결과 | 시간 |
|---|---|---|---|---|---|---|
${runs.map(({ persona, run }) => {
  const mine = cells.filter(({ id }) => id === persona.id);
  const formCount = surveyCount(pickCandidates(policies, persona.purpose).map(({ rule }) => rule as Rule), inputKeys(run));
  return `| ${persona.id} | ${run.state.counts.questions} | ${formCount} | ${run.state.counts.calls} | ${mine.filter(({ expected, actual }) => expected === actual).length}/${mine.length} | ${run.output.kind === "failed" ? "판단 실패" : "결과"} | ${run.seconds.toFixed(0)}초 |`;
}).join("\n")}
`;
mkdirSync("docs/evidence", { recursive: true });
const reportFile = `docs/evidence/v1.0-eval-${model}-${stamp}.md`;
writeFileSync(reportFile, report);
writeFileSync(`${folder}/summary.json`, `${JSON.stringify({ model, startedAt, criteria, blocked, changed, failed, calls, cost, seconds, errors: errors.map(({ persona, error }) => ({ id: persona.id, error })) }, null, 2)}\n`);
console.log(criteria.map((row) => row.join(" · ")).join("\n"));
console.log(`결과 표: ${reportFile}`);
