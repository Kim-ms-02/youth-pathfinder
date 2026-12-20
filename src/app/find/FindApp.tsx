"use client";

import { useEffect, useId, useRef, useState } from "react";
import centerFile from "../../../data/youth-centers.json";
import { buildIcs, deadlineEvents } from "../../lib/plan/ics.ts";
import { findCenters, type YouthCenter } from "../../lib/plan/plan.ts";
import type { Period, PolicyWindow } from "../../lib/policy/window.ts";
import { canStart, PURPOSES, purposeLabel, screenPurpose, type PurposeKey } from "../components/purposes.ts";
import { call, PolicyListView, RegionPicker, type Place, type PolicyList } from "../components/shared.tsx";

type Chip = { value: unknown; label: string };
type Question = { kind: "question"; key: string; text: string; input: "chips" | "age" | "date" | "region" | "months" | "multi"; chips: Chip[]; remaining: number };
type Status = "likely" | "check" | "notEligible";
type Outcome = {
  id: string; name: string; status: Status; unmet: string[]; unknown: string[]; exceptFor: string[];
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
  apply: { url: string | null; methods: string[]; description: string; place: string; altLinks?: { label: string; url: string }[] };
  snapshotDate?: string;
  window: PolicyWindow & { currentNotice?: Period & { title?: string } };
  sourceUrl: string | null;
  documents: { id: string; name: string; issuer: string; url: string | null; online: boolean }[];
};
// The browser keeps the conversation and sends it back each step. The server checks it again.
type AgentState = { purpose: string; status: string; counts: { questions: number; calls: number }; questions: { key: string; text: string; reason: string; answer: string | null; remainingBefore: number; remainingAfter: number | null }[] };

const STUDENT = [["highSchool", "고등학생"], ["enrolled", "대학 재학"], ["onLeave", "대학 휴학"], ["expectedGraduate", "대학 졸업예정"], ["graduated", "졸업"], ["none", "학생 아님"]] as const;
const JOB = [["unemployed", "일하지 않음"], ["under30Hours", "주 30시간 미만"], ["over30Hours", "주 30시간 이상"], ["selfEmployed", "사업자·프리랜서"]] as const;
const SAMPLES = [
  { label: "주소지가 다른 대학생", purpose: "housing", text: "세종에서 자취하는 대학교 3학년이에요. 주민등록은 아직 천안 본가로 되어 있어요. 스물두 살이고 월세가 부담돼서 도움받을 수 있는지 궁금해요." },
  { label: "군 복무한 구직자", purpose: "job", text: "만 36세이고 군 복무 24개월 했습니다. 세종에 살고 주소도 세종인데 회사 그만두고 구직 중이에요." },
  { label: "짧고 오타 많은 글", purpose: "housing", text: "ㅎㅇ 저 23인데 셰종 살구 휴학중임 주소는 공주 집이구여 월세 넘 비싸여ㅠㅠ" },
] as const;
const STATUSES = ["likely", "check", "notEligible"] as const;
const STATUS_LABELS = { likely: "받을 가능성 높음", check: "확인 필요", notEligible: "해당 없음" } as const;
const WINDOW_LABELS: Record<string, string> = {
  open: "지금 신청 가능", closed: "마감됨", upcoming: "신청 기간 전", always: "상시 신청", byNotice: "공고별 모집(공고 확인)", noticeOpen: "신청 기간 중 · 공고 조건 확인 필요",
};
const GROUP_LABELS: Record<string, string> = {
  careLeaver: "자립준비청년(보호종료)", youthFacility: "청소년복지시설 입·퇴소 청년", northKoreanDefector: "북한이탈청년",
  humidifierVictim: "가습기살균제 피해 청년", basicLivelihood: "기초생활수급 가구", singleParentFamily: "한부모가족", nearPoor: "차상위 가구",
  disability: "장애인",
};

type HouseholdIncome = { size: number; monthly: unknown };
function isHouseholdIncome(value: unknown): value is HouseholdIncome {
  return typeof value === "object" && value !== null && "size" in value && "monthly" in value;
}
function sizeLabel(size: number) {
  return size >= 7 ? "7명 이상" : `${size}명`;
}

function AnswerBox({ question, regions, onAnswer, onUnknown, onText, onFinish, busy }: {
  question: Question; regions: Record<string, string[]>; busy: boolean;
  onAnswer: (value: unknown, label: string) => void; onUnknown: () => void; onText: (text: string) => void; onFinish: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [place, setPlace] = useState<Place | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [freeText, setFreeText] = useState("");
  const [size, setSize] = useState<number | null>(null);
  const idBase = useId();
  const benefits = question.input === "multi" ? [...new Set(question.chips.flatMap(({ value }) => Object.keys(value as object)))] : [];
  // Household income chips carry {size, monthly}: ask the household size first, then only that size's ranges.
  const household = question.input === "chips" && question.chips.length > 0 && question.chips.every(({ value }) => isHouseholdIncome(value));
  const sizes = household ? [...new Set(question.chips.map(({ value }) => (value as HouseholdIncome).size))].sort((a, b) => a - b) : [];
  const shownChips = household
    ? (size === null ? [] : question.chips.filter(({ value }) => (value as HouseholdIncome).size === size))
    : question.input === "chips" ? question.chips : [];
  const wide = shownChips.length > 5;
  return (
    <div className="answer">
      {household && (
        size === null ? (
          <div className="answer" style={{ gap: 8 }}>
            <p className="meta" style={{ margin: 0 }}>먼저 함께 사는 가구원 수를 골라 주세요.</p>
            <div className="chips" role="group" aria-label="가구원 수">
              {sizes.map((n) => <button key={n} className="chip" disabled={busy} onClick={() => setSize(n)}>{sizeLabel(n)}</button>)}
            </div>
          </div>
        ) : (
          <div className="row-between">
            <p className="meta" style={{ margin: 0 }}>{sizeLabel(size)} 가구의 월 소득을 골라 주세요.</p>
            <button className="link" disabled={busy} onClick={() => setSize(null)}>가구원 수 다시 고르기</button>
          </div>
        )
      )}
      {shownChips.length > 0 && (
        <div className={wide ? "choice-list" : "chips"} role="group" aria-label="답 고르기">
          {shownChips.map((chip) => (
            <button key={chip.label} className={wide ? "choice" : "chip"} disabled={busy} onClick={() => onAnswer(chip.value, chip.label)}>
              {household ? chip.label.replace(/^[^,]+, /, "") : chip.label}
            </button>
          ))}
        </div>
      )}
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
        <div className="answer">
          <RegionPicker regions={regions} value={place} onChange={setPlace} label="지역" />
          <div><button disabled={busy || !place} onClick={() => place && onAnswer(place, place.sigungu ? `${place.sido} ${place.sigungu}` : place.sido)}>답하기</button></div>
        </div>
      )}
      {question.input === "multi" && (
        <div className="answer">
          <p className="meta" style={{ margin: 0 }}>해당하는 것을 모두 고른 뒤 &quot;선택 완료&quot;를 눌러 주세요. 없으면 고르지 않고 누르면 돼요.</p>
          <div className="choice-list" role="group" aria-label="해당하는 것 모두 고르기">
            {benefits.map((name) => {
              const label = question.chips.find(({ value }) => Object.entries(value as Record<string, boolean>).filter(([, on]) => on).map(([key]) => key).join() === name)?.label ?? name;
              return (
                <label key={name} className="choice check-choice" htmlFor={`${idBase}-${name}`}>
                  <input id={`${idBase}-${name}`} type="checkbox" checked={picked.has(name)} onChange={() => setPicked((previous) => { const next = new Set(previous); if (next.has(name)) next.delete(name); else next.add(name); return next; })} />
                  <span>{label}</span>
                </label>
              );
            })}
          </div>
          <div>
            <button disabled={busy} onClick={() => {
              const value = Object.fromEntries(benefits.map((name) => [name, picked.has(name)]));
              onAnswer(value, picked.size ? `${picked.size}개 받는 중` : "해당 없음");
            }}>선택 완료{picked.size ? ` (${picked.size}개)` : " (해당 없음)"}</button>
          </div>
        </div>
      )}
      <div className="unknown-row">
        <button className="chip" disabled={busy} onClick={onUnknown}>모르겠어요</button>
      </div>
      <form onSubmit={(event) => { event.preventDefault(); if (freeText.trim()) onText(freeText.trim()); }}>
        <input value={freeText} onChange={(event) => setFreeText(event.target.value)} placeholder="직접 적어서 답하기" maxLength={1000} aria-label="직접 적어서 답하기" />
        <button className="dark" disabled={busy}>보내기</button>
      </form>
      <div><button className="secondary" disabled={busy} onClick={onFinish}>지금 결과 보기</button></div>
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
      <div className="row" style={{ gap: 6 }}>
        <span className={`badge badge-${outcome.status}`}>{STATUS_LABELS[outcome.status]}</span>
        <span className={outcome.window === "closed" ? "badge badge-closed" : "badge badge-window"}>{WINDOW_LABELS[outcome.window]}</span>
      </div>
      <div>
        <h3>{outcome.name}</h3>
        {detail && <p className="meta" style={{ margin: "2px 0 0" }}>{detail.agency}</p>}
      </div>
      <p className="meta" style={{ margin: 0 }}>{detail && deadlineText(detail) ? `${deadlineText(detail)} · ` : ""}{detail?.snapshotDate ?? snapshotDate} 기준</p>
      {outcome.explanation && <p style={{ margin: 0 }}>{outcome.explanation}</p>}
      {outcome.status === "check" && outcome.unknown.length > 0 && <p className="card-soft tone-check" style={{ margin: 0 }}><b>확인할 조건</b> · {outcome.unknown.join(", ")}</p>}
      {outcome.status === "notEligible" && outcome.unmet.length > 0 && <p className="card-soft tone-notEligible" style={{ margin: 0 }}><b>맞지 않는 조건</b> · {outcome.unmet.join(" · ")}</p>}
      {outcome.exceptFor.length > 0 && <p style={{ margin: 0 }}>단, 아래 대상이면 신청할 수 있어요: {outcome.exceptFor.map((group) => GROUP_LABELS[group] ?? group).join(", ")}</p>}
      {outcome.checkBeforeApply.length > 0 && (
        <div>
          <p style={{ margin: 0, fontWeight: 700 }}>{outcome.status === "likely" ? "아래 항목을 충족하면 받을 가능성이 높아요." : "신청 전에 확인할 것"}</p>
          <ul style={{ margin: "4px 0 0", paddingLeft: 20 }}>{outcome.checkBeforeApply.map((item) => <li key={item}>{item}</li>)}</ul>
        </div>
      )}
      {detail?.sourceUrl && <div><a className="btn btn-ghost" href={detail.sourceUrl} target="_blank" rel="noreferrer">원문 보기</a></div>}
    </li>
  );
}

// For policies that cannot be applied for online: centers near where the person lives, else the finder page.
function CenterHint({ places }: { places: { living: Place | null; registered: Place | null } }) {
  const found = findCenters(centerFile.centers as YouthCenter[], places);
  const where = found.basedOn === "registered" ? "주소지" : "사는 곳";
  return (
    <div className="card-soft meta">
      <p style={{ margin: 0 }}>방문이 필요한 정책이에요. 가까운 청년센터에서 신청 준비를 상담받을 수 있어요.</p>
      {found.centers.length > 0 ? (
        <ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>
          {found.centers.slice(0, 3).map((center) => (
            <li key={center.id}>
              {center.name} · {center.address}{center.phone && <> · {center.phone}</>}
              {center.url && <> · <a href={center.url} target="_blank" rel="noreferrer">홈페이지</a></>}
            </li>
          ))}
          {found.match === "sido" && <li>{where}의 시·군·구에는 등록된 센터가 없어 같은 시·도의 센터를 보여 드려요.</li>}
        </ul>
      ) : (
        <p style={{ margin: "6px 0 0" }}>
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
  if (ordered.length === 0) return <p className="card">신청을 준비할 정책이 없어요.</p>;
  return (
    <section className="card" id="prepare" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 26, fontWeight: 900 }}>신청 준비</h2>
        <p className="meta" style={{ margin: "4px 0 0" }}>신청은 직접 해 주세요. 대신 제출하지 않아요.</p>
      </div>
      <h3 style={{ margin: 0, fontSize: 17 }}>추천 신청 순서</h3>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 12 }}>
        {ordered.map(({ detail, outcome, reason }, index) => {
          const alternative = result.alternatives.find(({ id }) => id === detail.id);
          return (
            <li key={detail.id} className="card-soft" style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
              <span className="step-no" style={{ width: 32, height: 32, fontSize: 15, flex: "none" }}>{index + 1}</span>
              <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
                <h4 style={{ margin: 0, fontSize: 17 }}>{detail.name}</h4>
                {reason && <p style={{ margin: 0 }}>{reason}</p>}
                {alternative && <p className="warn" style={{ margin: 0 }}>함께 받을 수 없어요: {alternative.insteadOf.map((id) => byId.get(id)?.name).join(", ")} 대신 고를 수 있어요. (원문: “{alternative.quote}”)</p>}
                {outcome.applyNowUrl
                  ? (
                    <div className="row" style={{ gap: 8 }}>
                      <a className="btn" href={outcome.applyNowUrl} target="_blank" rel="noreferrer">지금 신청</a>
                      {/* Other links in the data for the same policy, such as a youth-only product. */}
                      {detail.apply.altLinks?.map((link) => (
                        <a key={link.url} className="btn btn-ghost" href={link.url} target="_blank" rel="noreferrer">{link.label}</a>
                      ))}
                    </div>
                  )
                  : <p style={{ margin: 0 }}>{WINDOW_LABELS[outcome.window]}. {deadlineText(detail)}</p>}
                <p className="meta" style={{ margin: 0 }}>신청 방법: {detail.apply.description}</p>
                {!detail.apply.methods.includes("online") && <CenterHint places={places} />}
                {detail.documents.length > 0 && (
                  <details>
                    <summary style={{ minHeight: 44, display: "flex", alignItems: "center", cursor: "pointer", fontWeight: 700 }}>준비 서류 {detail.documents.length}개</summary>
                    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                      {detail.documents.map((document) => (
                        <li key={document.id} className="row" style={{ gap: 4 }}>
                          <label className="check"><input type="checkbox" /> {document.name}</label>
                          <span className="meta"> · {document.issuer}{document.url && <> · <a href={document.url} target="_blank" rel="noreferrer">발급</a></>}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {result.documentGroups.length > 0 && (
        <div>
          <h3 style={{ margin: "0 0 6px", fontSize: 17 }}>여러 정책에 같이 쓰는 서류</h3>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {result.documentGroups.map((group) => {
              const name = details.flatMap(({ documents }) => documents).find(({ id }) => id === group.documentId)?.name ?? group.documentId;
              return <li key={group.documentId}>{name}: {group.policyIds.map((id) => byId.get(id)?.name).join(", ")}</li>;
            })}
          </ul>
        </div>
      )}
      <div className="grid" style={{ ["--min" as string]: "260px" }}>
        <div className="card-soft" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <p style={{ margin: 0, fontWeight: 700 }}>신청서에 쓸 내용</p>
          <p className="meta" style={{ margin: 0 }}>알게 된 조건을 한 줄씩 복사해요.</p>
          <div className="row">
            <button className="dark" onClick={() => { void navigator.clipboard.writeText(summaryText); setCopied(true); }}>신청서에 쓸 내용 복사</button>
            {copied && <span role="status">복사했어요.</span>}
          </div>
        </div>
        <div className="card-soft tone-window" style={{ background: "var(--blue-bg)", color: "var(--blue-ink)", display: "flex", flexDirection: "column", gap: 10 }}>
          <p style={{ margin: 0, fontWeight: 700 }}>마감일 잊지 않게</p>
          <p style={{ margin: 0, fontSize: 14 }}>휴대폰·캘린더에 넣을 수 있는 파일이에요. 하루 전에 알려 줘요.</p>
          <div className="row">
            <button disabled={events.length === 0} onClick={download} style={{ background: "#1d4ed8", borderColor: "#1d4ed8" }}>마감 캘린더(.ics) 받기</button>
            {events.length === 0 && <span style={{ fontSize: 14 }}>아직 남은 마감일이 없어요.</span>}
          </div>
        </div>
      </div>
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

export function FindApp({ initialPurpose }: { initialPurpose: PurposeKey | null }) {
  const [regions, setRegions] = useState<Record<string, string[]>>({});
  const [snapshotDate, setSnapshotDate] = useState("");
  // Nothing is picked on plain /find; the person chooses before starting.
  const [purpose, setPurpose] = useState<string | null>(initialPurpose);
  // The purpose sent with "찾기 시작". Clicks after that do not change what the server works on.
  const [sentPurpose, setSentPurpose] = useState("");
  const [input, setInput] = useState("");
  // The text as sent, shown as the person's message while the conversation goes on.
  const [sentText, setSentText] = useState("");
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
  // Screen-only filter of the result cards. Judgments do not change.
  const [filter, setFilter] = useState<"all" | Status>("all");

  useEffect(() => {
    call({ action: "regions" }).then((data) => { setRegions(data.regions); setSnapshotDate(data.snapshotDate); }).catch(() => {});
  }, []);

  const loadList = async (listPurpose: string, from: { registered: Place | null; living: Place | null }) => {
    try {
      const data = await call({ action: "list", purpose: listPurpose, registeredRegion: from.registered, livingRegion: from.living });
      setList(data.list);
    } catch {
      setList(null);
    }
  };

  const apply = async (body: { action: string; purpose?: string } & Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const data = await call(body);
      if (data.output.kind === "listOnly") {
        setOutput(data.output);
        // Without Claude, a place named in the text counts as where the person lives, unless they chose one.
        await loadList(body.purpose ?? sentPurpose, { registered, living: living ?? data.placeInText ?? null });
        return;
      }
      setState(data.state);
      setSignature(data.signature);
      setOutput(data.output);
      setKnown(data.known);
      if (data.details) {
        setDetails(data.details);
        const conditions = data.state.conditions as Record<string, { value: Place }>;
        await loadList(data.state.purpose, { registered: conditions["registeredRegion"]?.value ?? registered, living: conditions["livingRegion"]?.value ?? living });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "요청을 처리하지 못했어요.");
    } finally {
      setBusy(false);
    }
  };

  const start = () => {
    if (!purpose) return;
    const chips: { key: string; value: unknown; label: string }[] = [];
    if (age) chips.push({ key: "age", value: Number(age), label: `만 ${age}세` });
    if (student) chips.push({ key: "studentStatus", value: student, label: STUDENT.find(([value]) => value === student)![1] });
    if (job) chips.push({ key: "jobStatus", value: job, label: JOB.find(([value]) => value === job)![1] });
    if (registered) chips.push({ key: "registeredRegion", value: registered, label: `주소지 ${registered.sido} ${registered.sigungu ?? ""}`.trim() });
    if (living) chips.push({ key: "livingRegion", value: living, label: `사는 곳 ${living.sido} ${living.sigungu ?? ""}`.trim() });
    setSentText(input);
    setSentPurpose(purpose);
    void apply({ action: "start", purpose, input, chips });
  };
  const step = (event: unknown) => void apply({ action: "step", state, signature, event });
  const reset = () => { setState(null); setSignature(null); setOutput(null); setKnown([]); setDetails([]); setList(null); setError(null); setFilter("all"); };

  const question = output?.kind === "question" ? output : null;
  const result = output?.kind === "result" || output?.kind === "failed" ? output.result : null;
  const asked = state?.counts.questions ?? 0;
  const questionCard = useRef<HTMLElement>(null);
  const questionId = question ? `${question.key}-${asked}` : null;
  // When a new question arrives, bring its card's first line into view if it is hidden under the sticky header or off screen.
  useEffect(() => {
    const card = questionCard.current;
    if (!questionId || !card) return;
    const top = card.getBoundingClientRect().top;
    const margin = parseFloat(getComputedStyle(card).scrollMarginTop) || 0;
    if (top < margin || top > window.innerHeight * 0.6) card.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [questionId]);

  if (!output) {
    return (
      <main className="container page">
        <p className="eyebrow">정책 찾기</p>
        <h1 style={{ margin: 0, fontSize: "clamp(26px, 5vw, 34px)", fontWeight: 900 }}>지금 상황을 편하게 적어 주세요</h1>
        <p className="lead" style={{ margin: "8px 0 20px" }}>모자란 조건만 골라서 물어요.{snapshotDate && ` 정책 정보는 ${snapshotDate} 기준이에요.`}</p>
        {error && <p className="error" role="alert">{error}</p>}
        <section className="card card-lift" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <label className="field">내 상황
            <textarea value={input} disabled={busy} onChange={(event) => setInput(event.target.value)} rows={4} maxLength={1000}
              placeholder="예: 세종에서 자취하는 대학생이에요. 주소는 아직 대전 본가로 되어 있어요." />
          </label>
          <div>
            <p className="field" style={{ margin: "0 0 8px" }}>무엇이 궁금하세요?</p>
            <div className="chips" role="group" aria-label="목적">
              {PURPOSES.map(([value, label]) => (
                <button key={value} className="chip" aria-pressed={purpose === value} disabled={busy} onClick={() => setPurpose(value)}>{label}</button>
              ))}
            </div>
            {!purpose && <p className="meta" role="status" style={{ margin: "8px 0 0" }}>무엇이 궁금한지 골라 주세요.</p>}
          </div>
          <details>
            <summary style={{ minHeight: 44, display: "flex", alignItems: "center", cursor: "pointer", fontWeight: 700 }}>나이·상태·지역 직접 고르기(선택)</summary>
            {/* A disabled fieldset turns off every field inside it while a request is in flight. */}
            <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <div className="grid" style={{ ["--min" as string]: "220px", marginTop: 8 }}>
              <label className="field">만 나이 <input type="number" min={10} max={80} value={age} onChange={(event) => setAge(event.target.value)} /></label>
              <label className="field">학생 상태 <select value={student} onChange={(event) => setStudent(event.target.value)}><option value="">선택 안 함</option>{STUDENT.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="field">일하는 상태 <select value={job} onChange={(event) => setJob(event.target.value)}><option value="">선택 안 함</option>{JOB.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            </div>
            <div className="grid" style={{ ["--min" as string]: "260px", marginTop: 12 }}>
              <RegionPicker regions={regions} value={registered} onChange={setRegistered} label="주민등록 주소지" />
              <RegionPicker regions={regions} value={living} onChange={setLiving} label="실제 사는 곳" />
            </div>
            </fieldset>
          </details>
          <div><button className="btn-lg" disabled={!canStart({ busy, input, purpose })} onClick={start}>{busy ? "찾는 중…" : "찾기 시작"}</button></div>
        </section>
        <section style={{ marginTop: 24 }}>
          <h2 style={{ margin: "0 0 10px", fontSize: 18 }}>가상 인물로 해 보기</h2>
          <div className="chips">
            {SAMPLES.map((sample) => (
              <button key={sample.label} className="secondary" disabled={busy} onClick={() => { setInput(sample.text); setPurpose(sample.purpose); }}>{sample.label}</button>
            ))}
          </div>
        </section>
      </main>
    );
  }

  const shownPurpose = purposeLabel(screenPurpose(state, sentPurpose));
  const counts = result ? Object.fromEntries(STATUSES.map((status) => [status, result.policies.filter((policy) => policy.status === status).length])) as Record<Status, number> : null;

  return (
    <main className="container page">
      <div className="row-between" style={{ marginBottom: 20 }}>
        <div>
          <p className="eyebrow">{shownPurpose} 정책 찾기</p>
          <h1 style={{ margin: 0, fontSize: "clamp(24px, 4.5vw, 30px)", fontWeight: 900 }}>
            {question ? "조건 몇 가지만 더 알려 주세요" : result ? "찾은 결과예요" : "정책 목록이에요"}
          </h1>
        </div>
        {question && (
          <div style={{ flex: "0 1 320px", minWidth: 220 }}>
            <div className="row-between" style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>
              <span>질문 {asked} / 10</span><span className="meta">지금 후보 {question.remaining}개</span>
            </div>
            <div className="progress" role="progressbar" aria-label="질문 진행" aria-valuemin={0} aria-valuemax={10} aria-valuenow={asked}>
              <span style={{ width: `${Math.min(100, (asked / 10) * 100)}%` }} />
            </div>
          </div>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      <div className="layout">
        <div className="main-col">
          {sentText && <p className="bubble-user" style={{ margin: 0 }}>{sentText}</p>}

          {question && (
            <section ref={questionCard} className="card card-lift question-card" aria-live="polite">
              <p className="eyebrow">질문 {asked}</p>
              <p className="question">{question.text}</p>
              <AnswerBox key={`${question.key}-${asked}`} question={question} regions={regions} busy={busy}
                onAnswer={(value, label) => step({ kind: "answer", key: question.key, value, label })}
                onUnknown={() => step({ kind: "unknown", key: question.key })}
                onText={(text) => step({ kind: "text", text })}
                onFinish={() => step({ kind: "finishNow" })} />
              {busy && <p className="meta" role="status">다음 질문을 고르는 중…</p>}
            </section>
          )}

          {output.kind === "failed" && <p className="error" role="alert">판단 실패: {output.message}</p>}

          {result && counts && (
            <>
              <section className="result-hero">
                <div style={{ flex: "1 1 420px", minWidth: 0 }}>
                  <p className="eyebrow">{shownPurpose} 정책 결과 · 질문 {asked}개</p>
                  <h2>{counts.likely > 0 ? "받을 가능성이 높은 정책이 있어요" : counts.check > 0 ? "확인하면 받을 수 있는 정책이 있어요" : "지금 조건으로는 맞는 정책이 없어요"}</h2>
                  {result.summary && <p>{result.summary}</p>}
                </div>
                <div className="row">
                  {STATUSES.map((status) => (
                    <div key={status} className={`tone-box tone-${status}`}><strong>{counts[status]}</strong>{STATUS_LABELS[status]}</div>
                  ))}
                </div>
              </section>
              {result.notice && <p className="notice" role="status">{result.notice}</p>}
              <section aria-label="정책 결과">
                <div className="chips" role="group" aria-label="결과 거르기" style={{ marginBottom: 16 }}>
                  {(["all", ...STATUSES] as const).map((key) => (
                    <button key={key} className="chip dark-on" aria-pressed={filter === key} onClick={() => setFilter(key)}>
                      {key === "all" ? `전체 ${result.policies.length}` : `${STATUS_LABELS[key]} ${counts[key]}`}
                    </button>
                  ))}
                </div>
                {STATUSES.filter((status) => filter === "all" || filter === status).map((status) => {
                  const items = result.policies.filter((policy) => policy.status === status);
                  if (items.length === 0) return null;
                  return (
                    <div key={status} style={{ marginBottom: 20 }}>
                      <h3 style={{ margin: "0 0 10px" }}>{STATUS_LABELS[status]} ({items.length})</h3>
                      <ul className="cards">{items.map((outcome) => <PolicyCard key={outcome.id} outcome={outcome} detail={details.find(({ id }) => id === outcome.id)} snapshotDate={snapshotDate} />)}</ul>
                    </div>
                  );
                })}
              </section>
              <Preparation result={result} details={details} known={known} places={placesOf(state, { living, registered })} />
            </>
          )}

          {output.kind === "listOnly" && <p className="card-soft" style={{ margin: 0 }}>이 목적은 자격 판정 없이 정책 목록만 보여 드려요.</p>}
          {list && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 22, fontWeight: 900 }}>다른 지역·기관 정책 목록</h2>
                <p className="meta" style={{ margin: "4px 0 0" }}>자격은 원문에서 확인하세요. 행안부·온통청년 자료 기준이에요.</p>
              </div>
              <PolicyListView list={list} />
            </section>
          )}
          <div className="row-between">
            <button className="link" onClick={reset}>처음부터 다시</button>
          </div>
        </div>

        {state && (
          <aside className="card panel" aria-label="판단 과정">
            <div>
              <h2>판단 과정</h2>
              <p className="meta" style={{ margin: "4px 0 0" }}>알게 된 조건과 그 근거예요.</p>
            </div>
            <ul className="known">
              {known.map((item) => (
                <li key={item.key}>{item.text}<div className="meta">{item.source === "input" ? "입력" : "답"}: “{item.quote}”</div></li>
              ))}
            </ul>
            {state.questions.length > 0 && (
              <div className="dashed">
                <h3>질문한 이유</h3>
                <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8, fontSize: 14 }}>
                  {state.questions.map((item, index) => (
                    <li key={index}>
                      {item.text}<div className="meta">{item.reason} · 후보 {item.remainingBefore}개{item.remainingAfter !== null ? ` → ${item.remainingAfter}개` : ""}{item.answer ? ` · 답: ${item.answer}` : ""}</div>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <p className="meta card-soft" style={{ margin: 0, background: "var(--no-bg)" }}>AI 호출 {state.counts.calls} / 15 · 주민번호, 계좌, 정확한 소득은 묻지 않아요.</p>
          </aside>
        )}
      </div>
    </main>
  );
}
