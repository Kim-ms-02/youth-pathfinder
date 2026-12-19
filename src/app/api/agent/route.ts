import documentFile from "../../../../data/documents.json" with { type: "json" };
import policyListFile from "../../../../data/policy-list.json" with { type: "json" };
import policyFile from "../../../../data/policies.json" with { type: "json" };
import { createModelCall } from "../../../lib/agent/claude.ts";
import { createRateLimiter, signState, verifyState } from "../../../lib/agent/guard.ts";
import { runStep, type StepEvent } from "../../../lib/agent/loop.ts";
import {
  createState, knownConditions, recordAnswer, regionIndex, validateState, type AgentState,
} from "../../../lib/agent/profile.ts";
import { POLICIES, type AppPolicy } from "../../../lib/agent/tools.ts";
import {
  arrangePolicyList, findPlaceInText, PURPOSE_FIELDS, type ListedPolicy, type Place,
} from "../../../lib/policy/policyList.ts";

export const runtime = "nodejs";
export const maxDuration = 60;

const limiter = createRateLimiter({ conversationsPerHour: 10, callsPerDay: 3000, callsPerHourPerAddress: 60 });
const MAX_TEXT = 1000;
// Signs the conversation state the browser carries (see signState). Set in .env.local and on Vercel.
const stateSecret = () => process.env["AGENT_STATE_SECRET"] ?? "";
const SECRET_MISSING = "서버 설정이 아직 끝나지 않아 대화를 시작할 수 없어요. 잠시 뒤에 다시 해 주세요.";

type Purpose = keyof typeof PURPOSE_FIELDS;
const isPurpose = (value: unknown): value is Purpose => typeof value === "string" && value in PURPOSE_FIELDS;

function koreanNow() {
  const shifted = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString();
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

const reply = (body: unknown, status = 200) => Response.json(body, { status });
const refuse = (message: string, status = 400) => reply({ error: message }, status);

const isPlace = (value: unknown): value is Place =>
  typeof value === "object" && value !== null && typeof (value as Place).sido === "string";

// What the result and preparation screens show, all from the data files.
function detailsOf(state: AgentState) {
  const documents = new Map(documentFile.documents.map((document) => [document.id, document]));
  return POLICIES.filter(({ purposes }) => purposes.includes(state.purpose)).map((policy: AppPolicy) => {
    const raw = (policyFile.policies as unknown as Record<string, unknown>[]).find(({ id }) => id === policy.id) ?? {};
    const sources = (raw["sources"] as { type: string; url: string }[] | undefined) ?? [];
    return {
      id: policy.id,
      name: policy.name,
      agency: raw["agency"],
      summary: raw["summary"],
      apply: raw["apply"],
      window: policy.window,
      // A policy checked again after the snapshot carries its own date.
      snapshotDate: typeof raw["snapshotDate"] === "string" ? raw["snapshotDate"] : policyFile.snapshotDate,
      sourceUrl: sources.find(({ type }) => type === "notice")?.url ?? sources[0]?.url ?? null,
      documents: policy.documents.map((id) => documents.get(id)).filter(Boolean),
    };
  });
}

function policyList(purpose: Purpose, registered: Place | undefined, living: Place | undefined, today: string) {
  return arrangePolicyList(policyListFile.policies as ListedPolicy[], purpose, { registered, living }, today);
}

// Only the step name and the kind of error reach the server log, never what the person wrote.
function logFailure(step: string, error: unknown) {
  console.error(`agent ${step} failed: ${error instanceof Error ? error.name : "unknown"}`);
}

export async function POST(request: Request) {
  const address = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return refuse("요청 형식이 맞지 않아요.");
  }
  const now = koreanNow();
  const snapshotDate = policyFile.snapshotDate;

  if (body["action"] === "regions") return reply({ regions: policyListFile.regions, snapshotDate });

  if (body["action"] === "list") {
    if (!isPurpose(body["purpose"])) return refuse("목적을 골라 주세요.");
    const registered = isPlace(body["registeredRegion"]) ? body["registeredRegion"] : undefined;
    const living = isPlace(body["livingRegion"]) ? body["livingRegion"] : undefined;
    return reply({ list: policyList(body["purpose"], registered, living, now.date), listSnapshotDate: policyListFile.snapshotDate });
  }

  let state: AgentState;
  let event: StepEvent;
  if (body["action"] === "start") {
    const { purpose, input } = body;
    if (!isPurpose(purpose)) return refuse("목적을 골라 주세요.");
    if (purpose !== "housing" && purpose !== "job") {
      const placeInText = typeof input === "string" ? findPlaceInText(input.slice(0, MAX_TEXT), regionIndex) : null;
      return reply({ output: { kind: "listOnly" }, placeInText, snapshotDate });
    }
    if (stateSecret().length < 16) {
      logFailure("start", new Error("config"));
      return refuse(SECRET_MISSING, 503);
    }
    if (typeof input !== "string" || !input.trim() || input.length > MAX_TEXT) return refuse(`상황을 ${MAX_TEXT}자 안으로 적어 주세요.`);
    if (!limiter.startConversation(address, Date.now())) {
      return refuse("한 시간에 시작할 수 있는 대화 수를 넘었어요. 잠시 뒤에 다시 해 주세요.", 429);
    }
    state = createState(purpose, input.trim());
    // Chips on the first screen are answers the person chose, so they are recorded as such.
    const chips = Array.isArray(body["chips"]) ? (body["chips"] as { key: string; value: unknown; label: string }[]) : [];
    try {
      for (const chip of chips.slice(0, 6)) recordAnswer(state, chip.key, chip.value, String(chip.label).slice(0, 100), now.date);
    } catch {
      return refuse("고른 값의 형식이 맞지 않아요.");
    }
    event = { kind: "start" };
  } else if (body["action"] === "step") {
    if (stateSecret().length < 16) {
      logFailure("step", new Error("config"));
      return refuse(SECRET_MISSING, 503);
    }
    // A state the server did not send as it is now (for example with lowered counts) is refused.
    if (!verifyState(body["state"], body["signature"], stateSecret())) {
      return refuse("대화 상태가 맞지 않아요. 처음부터 다시 해 주세요.");
    }
    const check = validateState(body["state"], now.date);
    if (!check.ok) {
      return refuse(check.reason === "overLimit" ? "이 대화에서 쓸 수 있는 질문이나 호출을 모두 썼어요." : "대화 상태가 맞지 않아요. 처음부터 다시 해 주세요.");
    }
    state = check.state;
    if (state.status !== "waiting") return refuse("이미 끝난 대화예요. 처음부터 다시 해 주세요.");
    const raw = body["event"] as StepEvent | undefined;
    if (raw?.kind === "text" && (typeof raw.text !== "string" || !raw.text.trim() || raw.text.length > MAX_TEXT)) return refuse("답을 다시 적어 주세요.");
    if (!raw || !["answer", "unknown", "text", "finishNow"].includes(raw.kind)) return refuse("답의 형식이 맞지 않아요.");
    event = raw;
  } else {
    return refuse("요청 형식이 맞지 않아요.");
  }

  if (!limiter.canCall(Date.now())) {
    return refuse("오늘 쓸 수 있는 AI 호출을 모두 썼어요. 내일 다시 해 주세요.", 429);
  }
  if (!limiter.canCallFrom(address, Date.now())) {
    return refuse("한 시간에 쓸 수 있는 AI 호출을 모두 썼어요. 한 시간쯤 뒤에 다시 해 주세요.", 429);
  }
  const callsBefore = state.counts.calls;
  try {
    const { output } = await runStep(state, event, { model: createModelCall(), now });
    limiter.addCalls(state.counts.calls - callsBefore, Date.now(), address);
    const finished = output.kind !== "question";
    const known = knownConditions(state, now.date);
    return reply({
      state, signature: signState(state, stateSecret()), output, known, snapshotDate, details: finished ? detailsOf(state) : undefined,
    });
  } catch (error) {
    limiter.addCalls(state.counts.calls - callsBefore, Date.now(), address);
    logFailure(event.kind, error);
    return refuse("답을 기록하지 못했어요. 처음부터 다시 해 주세요.");
  }
}
