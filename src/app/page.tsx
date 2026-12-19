"use client";

import { useEffect, useState } from "react";
import centerFile from "../../data/youth-centers.json";
import { buildIcs, deadlineEvents } from "../lib/plan/ics.ts";
import { findCenters, type YouthCenter } from "../lib/plan/plan.ts";
import type { Period, PolicyWindow } from "../lib/policy/window.ts";

type Place = { sido: string; sigungu: string | null };
type Chip = { value: unknown; label: string };
type Question = { kind: "question"; key: string; text: string; input: "chips" | "age" | "date" | "region" | "months" | "multi"; chips: Chip[]; remaining: number };
type Outcome = {
  id: string; name: string; status: "likely" | "check" | "notEligible"; unmet: string[]; unknown: string[]; exceptFor: string[];
  checkBeforeApply: string[]; window: string; applyNowUrl: string | null; explanation: string | null;
};
type Result = {
  summary: string | null; notice: string | null; policies: Outcome[]; order: { id: string; reason: string | null }[]; together: string[];
  alternatives: { id: string; insteadOf: string[]; quote: string }[]; documentGroups: { documentId: string; policyIds: string[] }[];
};
type Output = Question | { kind: "result"; result: Result } | { kind: "failed"; message: string; result: Result } | { kind: "listOnly" };
// text: the condition as a sentence ("본인 명의 집이 없어요", "지금 사는 집의 계약 종류: 월세").
type Known = { key: string; label: string; value: string; text: string; quote: string; source: "input" | "answer" };
type Detail = {
  id: string; name: string; agency: string; summary: string;
  apply: { url: string | null; methods: string[]; description: string; place: string };
  window: PolicyWindow & { currentNotice?: Period & { title?: string } };
  sourceUrl: string | null;
  documents: { id: string; name: string; issuer: string; url: string | null; online: boolean }[];
};
type Listed = {
  id: string; name: string; summary: string | null; agency: string; url: string; deadline: string; updatedAt: string; closed: boolean;
  source?: "youthCenter";
};
type PolicyList = { registered: Listed[]; living: Listed[]; national: Listed[] };
// The browser keeps the conversation and sends it back each step. The server checks it again.
type AgentState = { status: string; counts: { questions: number; calls: number }; questions: { key: string; text: string; reason: string; answer: string | null; remainingBefore: number; remainingAfter: number | null }[] };

const PURPOSES = [
  ["housing", "주거"], ["job", "취업"], ["education", "교육·자격증"], ["financeLiving", "금융·생활"],
  ["culture", "문화"], ["health", "건강"], ["welfareLegal", "복지·법률"], ["farmingFishing", "농어업"],
] as const;
const STUDENT = [["highSchool", "고등학생"], ["enrolled", "대학 재학"], ["onLeave", "대학 휴학"], ["expectedGraduate", "대학 졸업예정"], ["graduated", "졸업"], ["none", "학생 아님"]] as const;
const JOB = [["unemployed", "일하지 않음"], ["under30Hours", "주 30시간 미만"], ["over30Hours", "주 30시간 이상"], ["selfEmployed", "사업자·프리랜서"]] as const;
const SAMPLES = [
  { label: "주소지가 다른 대학생", purpose: "housing", text: "세종에서 자취하는 대학교 3학년이에요. 주민등록은 아직 천안 본가로 되어 있어요. 스물두 살이고 월세가 부담돼서 도움받을 수 있는지 궁금해요." },
  { label: "군 복무한 구직자", purpose: "job", text: "만 36세이고 군 복무 24개월 했습니다. 세종에 살고 주소도 세종인데 회사 그만두고 구직 중이에요." },
  { label: "짧고 오타 많은 글", purpose: "housing", text: "ㅎㅇ 저 23인데 셰종 살구 휴학중임 주소는 공주 집이구여 월세 넘 비싸여ㅠㅠ" },
] as const;
const STATUS_LABELS = { likely: "받을 가능성 높음", check: "확인 필요", notEligible: "해당 없음" } as const;
const WINDOW_LABELS: Record<string, string> = {
  open: "지금 신청 가능", closed: "마감됨", upcoming: "신청 기간 전", always: "상시 신청", byNotice: "공고별 모집(공고 확인)",
};
const GROUP_LABELS: Record<string, string> = {
  careLeaver: "자립준비청년(보호종료)", youthFacility: "청소년복지시설 입·퇴소 청년", northKoreanDefector: "북한이탈청년",
  humidifierVictim: "가습기살균제 피해 청년", basicLivelihood: "기초생활수급 가구", singleParentFamily: "한부모가족", nearPoor: "차상위 가구",
  disability: "장애인",
};

async function call(body: unknown) {
  const response = await fetch("/api/agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "요청을 처리하지 못했어요.");
  return data;
}

function RegionPicker({ regions, value, onChange, label }: { regions: Record<string, string[]>; value: Place | null; onChange: (place: Place | null) => void; label: string }) {
  const sigungus = value ? regions[value.sido] ?? [] : [];
  return (
    <fieldset>
      <legend>{label}</legend>
      <select aria-label={`${label} 시·도`} value={value?.sido ?? ""} onChange={(event) => onChange(event.target.value ? { sido: event.target.value, sigungu: null } : null)}>
        <option value="">시·도 고르기(선택)</option>
        {Object.keys(regions).map((sido) => <option key={sido}>{sido}</option>)}
      </select>
      {sigungus.length > 0 && (
        <select aria-label={`${label} 시·군·구`} value={value?.sigungu ?? ""} onChange={(event) => onChange({ sido: value!.sido, sigungu: event.target.value || null })}>
          <option value="">시·군·구(선택)</option>
          {sigungus.map((name) => <option key={name}>{name}</option>)}
        </select>
      )}
    </fieldset>
  );
}

function AnswerBox({ question, regions, onAnswer, onUnknown, onText, onFinish, busy }: {
  question: Question; regions: Record<string, string[]>; busy: boolean;
  onAnswer: (value: unknown, label: string) => void; onUnknown: () => void; onText: (text: string) => void; onFinish: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [place, setPlace] = useState<Place | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [freeText, setFreeText] = useState("");
  const benefits = question.input === "multi" ? [...new Set(question.chips.flatMap(({ value }) => Object.keys(value as object)))] : [];
  return (
    <div className="answer">
      {question.input === "chips" && question.chips.map((chip) => (
        <button key={chip.label} disabled={busy} onClick={() => onAnswer(chip.value, chip.label)}>{chip.label}</button>
      ))}
      {(question.input === "age" || question.input === "months") && (
        <form onSubmit={(event) => { event.preventDefault(); const n = Number(typed); if (Number.isInteger(n) && typed !== "") onAnswer(n, question.input === "age" ? `만 ${n}세` : n ? `${n}개월` : "복무하지 않음"); }}>
          <input type="number" min={0} value={typed} onChange={(event) => setTyped(event.target.value)} aria-label={question.input === "age" ? "만 나이" : "복무 개월 수"} />
          <span>{question.input === "age" ? "세" : "개월 (안 했으면 0)"}</span>
          <button disabled={busy}>답하기</button>
        </form>
      )}
      {question.input === "date" && (
        <form onSubmit={(event) => { event.preventDefault(); if (typed) onAnswer(typed, typed); }}>
          <input type="date" value={typed} onChange={(event) => setTyped(event.target.value)} aria-label="생년월일" />
          <button disabled={busy}>답하기</button>
        </form>
      )}
      {question.input === "region" && (
        <div>
          <RegionPicker regions={regions} value={place} onChange={setPlace} label="지역" />
          <button disabled={busy || !place} onClick={() => place && onAnswer(place, place.sigungu ? `${place.sido} ${place.sigungu}` : place.sido)}>답하기</button>
        </div>
      )}
      {question.input === "multi" && (
        <div>
          {benefits.map((name) => {
            const label = question.chips.find(({ value }) => Object.entries(value as Record<string, boolean>).filter(([, on]) => on).map(([key]) => key).join() === name)?.label ?? name;
            return (
              <label key={name} className="check">
                <input type="checkbox" checked={picked.has(name)} onChange={() => setPicked((previous) => { const next = new Set(previous); if (next.has(name)) next.delete(name); else next.add(name); return next; })} />
                {label}
              </label>
            );
          })}
          <button disabled={busy} onClick={() => {
            const value = Object.fromEntries(benefits.map((name) => [name, picked.has(name)]));
            onAnswer(value, picked.size ? `${picked.size}개 받는 중` : "해당 없음");
          }}>답하기 (해당 없으면 그냥 누르기)</button>
        </div>
      )}
      <button className="secondary" disabled={busy} onClick={onUnknown}>모르겠어요</button>
      <form className="free" onSubmit={(event) => { event.preventDefault(); if (freeText.trim()) onText(freeText.trim()); }}>
        <input value={freeText} onChange={(event) => setFreeText(event.target.value)} placeholder="직접 적어서 답하기" maxLength={1000} aria-label="직접 적어서 답하기" />
        <button disabled={busy}>보내기</button>
      </form>
      <button className="secondary" disabled={busy} onClick={onFinish}>지금 결과 보기</button>
    </div>
  );
}

function deadlineText(detail: Detail) {
  const { window } = detail;
  const period = window.kind === "fixed" ? window : window.currentNotice;
  const parts: string[] = [];
  if (period?.end) parts.push(`신청 ${period.start ?? ""} ~ ${period.end}${period.endTime ? ` ${period.endTime}` : ""}`);
  else if (window.lastPeriod?.end) parts.push(`작년 신청 ${window.lastPeriod.start} ~ ${window.lastPeriod.end}`);
  if (window.nextExpected) parts.push(`다음 공고 ${window.nextExpected.text}${window.nextExpected.estimated ? "(추정)" : ""}`);
  return parts.join(" · ");
}

function PolicyCard({ outcome, detail, snapshotDate }: { outcome: Outcome; detail?: Detail; snapshotDate: string }) {
  return (
    <li className="card">
      <h4>{outcome.name}</h4>
      <p className="meta">{WINDOW_LABELS[outcome.window]}{detail && deadlineText(detail) ? ` · ${deadlineText(detail)}` : ""} · {snapshotDate} 기준</p>
      {outcome.explanation && <p>{outcome.explanation}</p>}
      {outcome.status === "check" && outcome.unknown.length > 0 && <p>확인할 조건: {outcome.unknown.join(", ")}</p>}
      {outcome.status === "notEligible" && outcome.unmet.length > 0 && <p>맞지 않는 조건: {outcome.unmet.join(" · ")}</p>}
      {outcome.exceptFor.length > 0 && <p>단, 아래 대상이면 신청할 수 있어요: {outcome.exceptFor.map((group) => GROUP_LABELS[group] ?? group).join(", ")}</p>}
      {outcome.checkBeforeApply.length > 0 && (
        <div>
          <p>{outcome.status === "likely" ? "아래 항목을 충족하면 받을 가능성이 높아요." : "신청 전에 확인할 것"}</p>
          <ul>{outcome.checkBeforeApply.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
      )}
      {detail?.sourceUrl && <a href={detail.sourceUrl} target="_blank" rel="noreferrer">원문 보기</a>}
    </li>
  );
}

function ListSection({ title, items }: { title: string; items: Listed[] }) {
  const [shown, setShown] = useState(5);
  if (items.length === 0) return null;
  return (
    <section>
      <h4>{title} ({items.length})</h4>
      <ul>
        {items.slice(0, shown).map((item) => (
          <li key={item.id}>
            <a href={item.url} target="_blank" rel="noreferrer">{item.name}</a>{item.closed && <strong> 마감</strong>}
            <div className="meta">
              {item.agency} · 신청기한: {item.deadline} · {item.updatedAt} 수정 · 출처 {item.source === "youthCenter" ? "온통청년" : "행정안전부"}
            </div>
          </li>
        ))}
      </ul>
      {shown < items.length && <button className="secondary" onClick={() => setShown(shown + 10)}>더 보기</button>}
    </section>
  );
}

// For policies that cannot be applied for online: centers near where the person lives, else the finder page.
function CenterHint({ places }: { places: { living: Place | null; registered: Place | null } }) {
  const found = findCenters(centerFile.centers as YouthCenter[], places);
  const where = found.basedOn === "registered" ? "주소지" : "사는 곳";
  return (
    <div className="meta">
      <p>방문이 필요한 정책이에요. 가까운 청년센터에서 신청 준비를 상담받을 수 있어요.</p>
      {found.centers.length > 0 ? (
        <ul>
          {found.centers.slice(0, 3).map((center) => (
            <li key={center.id}>
              {center.name} · {center.address}{center.phone && <> · {center.phone}</>}
              {center.url && <> · <a href={center.url} target="_blank" rel="noreferrer">홈페이지</a></>}
            </li>
          ))}
          {found.match === "sido" && <li>{where}의 시·군·구에는 등록된 센터가 없어 같은 시·도의 센터를 보여 드려요.</li>}
        </ul>
      ) : (
        <p>
          {found.basedOn ? `${where} 근처 센터 정보를 받지 못했어요. ` : ""}
          <a href={centerFile.finderUrl} target="_blank" rel="noreferrer">온통청년 청년센터 찾기</a>에서 가까운 센터를 찾아보세요.
        </p>
      )}
    </div>
  );
}

function Preparation({ result, details, known, places }: {
  result: Result; details: Detail[]; known: Known[]; places: { living: Place | null; registered: Place | null };
}) {
  const byId = new Map(details.map((detail) => [detail.id, detail]));
  const outcomeOf = (id: string) => result.policies.find((policy) => policy.id === id);
  const ordered = result.order.map(({ id, reason }) => ({ detail: byId.get(id)!, outcome: outcomeOf(id)!, reason })).filter(({ detail }) => detail);
  const [copied, setCopied] = useState(false);
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  const events = deadlineEvents(ordered.map(({ detail }) => detail), today);
  const download = () => {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
    const url = URL.createObjectURL(new Blob([buildIcs(events, stamp)], { type: "text/calendar" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "청년정책-마감.ics";
    link.click();
    URL.revokeObjectURL(url);
  };
  const summaryText = known.map(({ text }) => text).join("\n");
  if (ordered.length === 0) return <p>신청을 준비할 정책이 없어요.</p>;
  return (
    <section>
      <h3>신청 준비</h3>
      <ol>
        {ordered.map(({ detail, outcome, reason }) => {
          const alternative = result.alternatives.find(({ id }) => id === detail.id);
          return (
            <li key={detail.id} className="card">
              <h4>{detail.name}</h4>
              {reason && <p>{reason}</p>}
              {alternative && <p className="warn">함께 받을 수 없어요: {alternative.insteadOf.map((id) => byId.get(id)?.name).join(", ")} 대신 고를 수 있어요. (원문: “{alternative.quote}”)</p>}
              {outcome.applyNowUrl
                ? <a className="button" href={outcome.applyNowUrl} target="_blank" rel="noreferrer">지금 신청</a>
                : <p>{WINDOW_LABELS[outcome.window]}. {deadlineText(detail)}</p>}
              <p className="meta">신청 방법: {detail.apply.description}</p>
              {!detail.apply.methods.includes("online") && <CenterHint places={places} />}
              {detail.documents.length > 0 && (
                <details>
                  <summary>준비 서류 {detail.documents.length}개</summary>
                  <ul>
                    {detail.documents.map((document) => (
                      <li key={document.id}>
                        <label className="check"><input type="checkbox" /> {document.name}</label>
                        <span className="meta"> · {document.issuer}{document.url && <> · <a href={document.url} target="_blank" rel="noreferrer">발급</a></>}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          );
        })}
      </ol>
      {result.documentGroups.length > 0 && (
        <div>
          <h4>여러 정책에 같이 쓰는 서류</h4>
          <ul>
            {result.documentGroups.map((group) => {
              const name = details.flatMap(({ documents }) => documents).find(({ id }) => id === group.documentId)?.name ?? group.documentId;
              return <li key={group.documentId}>{name}: {group.policyIds.map((id) => byId.get(id)?.name).join(", ")}</li>;
            })}
          </ul>
        </div>
      )}
      <button onClick={() => { void navigator.clipboard.writeText(summaryText); setCopied(true); }}>신청서에 쓸 내용 복사</button>
      {copied && <span> 복사했어요.</span>}
      <button disabled={events.length === 0} onClick={download}>마감 캘린더(.ics) 받기</button>
      {events.length === 0 && <span className="meta"> 아직 남은 마감일이 없어요.</span>}
    </section>
  );
}

// Places the agent learned win over the ones picked on the first screen.
function placesOf(state: AgentState | null, picked: { living: Place | null; registered: Place | null }) {
  const conditions = ((state as { conditions?: Record<string, { value?: Place } | undefined> } | null)?.conditions) ?? {};
  return {
    living: conditions["livingRegion"]?.value ?? picked.living,
    registered: conditions["registeredRegion"]?.value ?? picked.registered,
  };
}

export default function HomePage() {
  const [regions, setRegions] = useState<Record<string, string[]>>({});
  const [snapshotDate, setSnapshotDate] = useState("");
  const [purpose, setPurpose] = useState<string>("housing");
  const [input, setInput] = useState("");
  const [age, setAge] = useState("");
  const [student, setStudent] = useState("");
  const [job, setJob] = useState("");
  const [registered, setRegistered] = useState<Place | null>(null);
  const [living, setLiving] = useState<Place | null>(null);
  const [state, setState] = useState<AgentState | null>(null);
  // The server's signature over the state, sent back unchanged with the next step.
  const [signature, setSignature] = useState<string | null>(null);
  const [output, setOutput] = useState<Output | null>(null);
  const [known, setKnown] = useState<Known[]>([]);
  const [details, setDetails] = useState<Detail[]>([]);
  const [list, setList] = useState<PolicyList | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call({ action: "regions" }).then((data) => { setRegions(data.regions); setSnapshotDate(data.snapshotDate); }).catch(() => {});
  }, []);

  const loadList = async (from: { registered: Place | null; living: Place | null }) => {
    try {
      const data = await call({ action: "list", purpose, registeredRegion: from.registered, livingRegion: from.living });
      setList(data.list);
    } catch {
      setList(null);
    }
  };

  const apply = async (body: unknown) => {
    setBusy(true);
    setError(null);
    try {
      const data = await call(body);
      if (data.output.kind === "listOnly") {
        setOutput(data.output);
        // Without Claude, a place named in the text counts as where the person lives, unless they chose one.
        await loadList({ registered, living: living ?? data.placeInText ?? null });
        return;
      }
      setState(data.state);
      setSignature(data.signature);
      setOutput(data.output);
      setKnown(data.known);
      if (data.details) {
        setDetails(data.details);
        const conditions = data.state.conditions as Record<string, { value: Place }>;
        await loadList({ registered: conditions["registeredRegion"]?.value ?? registered, living: conditions["livingRegion"]?.value ?? living });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "요청을 처리하지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  const start = () => {
    const chips: { key: string; value: unknown; label: string }[] = [];
    if (age) chips.push({ key: "age", value: Number(age), label: `만 ${age}세` });
    if (student) chips.push({ key: "studentStatus", value: student, label: STUDENT.find(([value]) => value === student)![1] });
    if (job) chips.push({ key: "jobStatus", value: job, label: JOB.find(([value]) => value === job)![1] });
    if (registered) chips.push({ key: "registeredRegion", value: registered, label: `주소지 ${registered.sido} ${registered.sigungu ?? ""}`.trim() });
    if (living) chips.push({ key: "livingRegion", value: living, label: `사는 곳 ${living.sido} ${living.sigungu ?? ""}`.trim() });
    void apply({ action: "start", purpose, input, chips });
  };
  const step = (event: unknown) => void apply({ action: "step", state, signature, event });
  const reset = () => { setState(null); setSignature(null); setOutput(null); setKnown([]); setDetails([]); setList(null); setError(null); };

  const question = output?.kind === "question" ? output : null;
  const result = output?.kind === "result" || output?.kind === "failed" ? output.result : null;

  return (
    <main>
      <h1>받을 수 있는 청년정책 찾기</h1>
      {snapshotDate && <p className="meta">정책 정보는 {snapshotDate} 기준이에요.</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {!output && (
        <section>
          <h2>상황을 적어 주세요</h2>
          <textarea value={input} onChange={(event) => setInput(event.target.value)} rows={4} maxLength={1000}
            placeholder="예: 세종에서 자취하는 대학생이에요. 주소는 아직 대전 본가로 되어 있어요." aria-label="내 상황" />
          <div className="chips" role="radiogroup" aria-label="목적">
            {PURPOSES.map(([value, label]) => (
              <button key={value} className={purpose === value ? "on" : ""} aria-pressed={purpose === value} onClick={() => setPurpose(value)}>{label}</button>
            ))}
          </div>
          <details>
            <summary>나이·상태·지역 직접 고르기(선택)</summary>
            <label>만 나이 <input type="number" min={10} max={80} value={age} onChange={(event) => setAge(event.target.value)} /></label>
            <label>학생 상태 <select value={student} onChange={(event) => setStudent(event.target.value)}><option value="">선택 안 함</option>{STUDENT.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>일하는 상태 <select value={job} onChange={(event) => setJob(event.target.value)}><option value="">선택 안 함</option>{JOB.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <RegionPicker regions={regions} value={registered} onChange={setRegistered} label="주민등록 주소지" />
            <RegionPicker regions={regions} value={living} onChange={setLiving} label="실제 사는 곳" />
          </details>
          <button disabled={busy || !input.trim()} onClick={start}>{busy ? "찾는 중…" : "찾기 시작"}</button>
          <h3>가상 인물로 해 보기</h3>
          <div className="chips">
            {SAMPLES.map((sample) => (
              <button key={sample.label} className="secondary" onClick={() => { setInput(sample.text); setPurpose(sample.purpose); }}>{sample.label}</button>
            ))}
          </div>
        </section>
      )}

      {output && (
        <div className="layout">
          <div>
            {question && (
              <section>
                <h2>질문 {state?.counts.questions} / 7</h2>
                <p className="question">{question.text}</p>
                <p className="meta">지금 후보 {question.remaining}개</p>
                <AnswerBox key={`${question.key}-${state?.counts.questions}`} question={question} regions={regions} busy={busy}
                  onAnswer={(value, label) => step({ kind: "answer", key: question.key, value, label })}
                  onUnknown={() => step({ kind: "unknown", key: question.key })}
                  onText={(text) => step({ kind: "text", text })}
                  onFinish={() => step({ kind: "finishNow" })} />
                {busy && <p className="meta">다음 질문을 고르는 중…</p>}
              </section>
            )}
            {output.kind === "failed" && <p className="error" role="alert">판단 실패: {output.message}</p>}
            {result && (
              <section>
                <h2>결과</h2>
                {result.notice && <p className="notice">{result.notice}</p>}
                {result.summary && <p>{result.summary}</p>}
                {(["likely", "check", "notEligible"] as const).map((status) => {
                  const items = result.policies.filter((policy) => policy.status === status);
                  if (items.length === 0) return null;
                  return (
                    <div key={status}>
                      <h3>{STATUS_LABELS[status]} ({items.length})</h3>
                      <ul>{items.map((outcome) => <PolicyCard key={outcome.id} outcome={outcome} detail={details.find(({ id }) => id === outcome.id)} snapshotDate={snapshotDate} />)}</ul>
                    </div>
                  );
                })}
                <Preparation result={result} details={details} known={known} places={placesOf(state, { living, registered })} />
              </section>
            )}
            {output.kind === "listOnly" && <p>이 목적은 자격 판정 없이 정책 목록만 보여 드려요.</p>}
            {list && (
              <section>
                <h3>다른 지역·기관 정책 목록</h3>
                <p className="meta">자격은 원문에서 확인하세요. 행안부 공공서비스 정보 기준이에요.</p>
                <ListSection title="주소지 정책" items={list.registered} />
                <ListSection title="사는 곳 정책" items={list.living} />
                <ListSection title="전국 정책" items={list.national} />
              </section>
            )}
            {(result || output.kind === "listOnly") && <button onClick={reset}>처음부터 다시</button>}
          </div>
          {state && (
            <aside>
              <h2>판단 과정</h2>
              <h3>알게 된 조건</h3>
              <ul>
                {known.map((item) => (
                  <li key={item.key}>{item.text}<div className="meta">{item.source === "input" ? "입력" : "답"}: “{item.quote}”</div></li>
                ))}
              </ul>
              <h3>질문한 이유</h3>
              <ol>
                {state.questions.map((asked, index) => (
                  <li key={index}>
                    {asked.text}<div className="meta">{asked.reason} · 후보 {asked.remainingBefore}개{asked.remainingAfter !== null ? ` → ${asked.remainingAfter}개` : ""}{asked.answer ? ` · 답: ${asked.answer}` : ""}</div>
                  </li>
                ))}
              </ol>
              <p className="meta">AI 호출 {state.counts.calls} / 15</p>
            </aside>
          )}
        </div>
      )}
    </main>
  );
}
