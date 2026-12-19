"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PURPOSES, type PurposeKey } from "../components/purposes.ts";
import { call, PolicyListView, RegionPicker, type Listed, type Place, type PolicyList } from "../components/shared.tsx";

// The second layer on its own: lists by field and place, without judging eligibility.
export function BrowseApp({ initialField }: { initialField: PurposeKey }) {
  const [field, setField] = useState<PurposeKey>(initialField);
  const [regions, setRegions] = useState<Record<string, string[]>>({});
  const [snapshotDate, setSnapshotDate] = useState("");
  const [registered, setRegistered] = useState<Place | null>(null);
  const [living, setLiving] = useState<Place | null>(null);
  const [query, setQuery] = useState("");
  const [list, setList] = useState<PolicyList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call({ action: "regions" }).then((data) => setRegions(data.regions)).catch(() => {});
  }, []);

  useEffect(() => {
    let current = true;
    setError(null);
    call({ action: "list", purpose: field, registeredRegion: registered, livingRegion: living })
      .then((data) => { if (current) { setList(data.list); setSnapshotDate(data.listSnapshotDate); } })
      .catch((caught) => { if (current) setError(caught instanceof Error ? caught.message : "목록을 불러오지 못했어요."); });
    return () => { current = false; };
  }, [field, registered, living]);

  // Screen-only search by name or summary.
  const words = query.trim().split(/\s+/).filter(Boolean);
  const matches = (item: Listed) => words.every((word) => `${item.name} ${item.summary ?? ""} ${item.agency}`.includes(word));
  const shown = list && { registered: list.registered.filter(matches), living: list.living.filter(matches), national: list.national.filter(matches) };
  const total = shown ? shown.registered.length + shown.living.length + shown.national.length : 0;
  const judged = field === "housing" || field === "job";

  return (
    <main className="container page">
      <h1 style={{ margin: 0, fontSize: "clamp(26px, 5vw, 32px)", fontWeight: 900 }}>정책 둘러보기</h1>
      <p className="lead" style={{ margin: "8px 0 20px" }}>
        지역과 분야로 정책 목록을 볼 수 있어요. 여기 정책은 자격을 판단하지 않았으니 원문에서 확인해 주세요.
        {snapshotDate && ` 목록은 ${snapshotDate} 기준이에요.`}
      </p>

      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 16, marginBottom: 28 }} aria-label="거르기">
        <div className="chips" role="group" aria-label="분야">
          {PURPOSES.map(([key, label]) => (
            <button key={key} className="chip" aria-pressed={field === key} onClick={() => setField(key)}>{label}</button>
          ))}
        </div>
        <div className="grid" style={{ ["--min" as string]: "260px" }}>
          <RegionPicker regions={regions} value={registered} onChange={setRegistered} label="주민등록 주소지" />
          <RegionPicker regions={regions} value={living} onChange={setLiving} label="실제로 사는 곳" />
          <label className="field">이름이나 내용으로 찾기
            <input type="text" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="예: 구직, 창업, 장학금" />
          </label>
        </div>
      </section>

      {error && <p className="error" role="alert">{error}</p>}
      {shown && (
        <>
          <p className="meta" role="status" style={{ margin: "0 0 16px" }}>
            {words.length > 0 ? `"${query.trim()}" 검색 결과 ${total}개` : `정책 ${total}개`}
            {!registered && !living && " · 주소지나 사는 곳을 고르면 그 지역 정책도 보여요."}
          </p>
          {total === 0 ? <p className="card-soft">조건에 맞는 정책이 없어요.</p> : <PolicyListView list={shown} />}
        </>
      )}

      {judged && (
        <Link className="card row-between" href={`/find?purpose=${field}`} style={{ marginTop: 36, background: "var(--accent-soft)", borderColor: "var(--accent-soft)", color: "var(--ink)", textDecoration: "none" }}>
          <span>
            <span style={{ display: "block", fontSize: 18, fontWeight: 700 }}>{field === "housing" ? "주거" : "취업"} 정책은 자격까지 판단해 드려요</span>
            <span style={{ color: "var(--accent-ink)" }}>몇 가지 질문으로 받을 가능성을 알려 드려요.</span>
          </span>
          <span className="btn">내 자격 확인하기</span>
        </Link>
      )}
    </main>
  );
}
