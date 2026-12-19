"use client";

import { useState } from "react";

// Shared by /find and /browse: the server call, the region picker and the second-layer policy list.

export type Place = { sido: string; sigungu: string | null };
export type Listed = {
  id: string; name: string; summary: string | null; agency: string; url: string; deadline: string; updatedAt: string; closed: boolean;
  source?: "youthCenter";
};
export type PolicyList = { registered: Listed[]; living: Listed[]; national: Listed[] };


export async function call(body: unknown) {
  const response = await fetch("/api/agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "요청을 처리하지 못했어요.");
  return data;
}

export const placeText = (place: Place) => `${place.sido} ${place.sigungu ?? ""}`.trim();

export function RegionPicker({ regions, value, onChange, label }: {
  regions: Record<string, string[]>; value: Place | null; onChange: (place: Place | null) => void; label: string;
}) {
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

export function ListSection({ title, items }: { title: string; items: Listed[] }) {
  const [shown, setShown] = useState(5);
  if (items.length === 0) return null;
  return (
    <section>
      <div className="row" style={{ alignItems: "baseline", marginBottom: 10 }}>
        <h3 style={{ margin: 0, fontSize: 20 }}>{title}</h3>
        <span className="meta">{items.length}개</span>
      </div>
      <ul className="list">
        {items.slice(0, shown).map((item) => (
          <li key={item.id}>
            <a className={item.closed ? "item closed" : "item"} href={item.url} target="_blank" rel="noreferrer">
              <span className="item-main">
                <span className="item-name">{item.name}</span>
                <span className="meta" style={{ display: "block" }}>
                  {item.agency} · 신청기한: {item.deadline} · {item.updatedAt} 수정
                </span>
              </span>
              <span className="row" style={{ gap: 6 }}>
                {item.closed && <span className="badge badge-closed">마감</span>}
                <span className="badge">출처 {item.source === "youthCenter" ? "온통청년" : "행정안전부"}</span>
                <span className="item-more">원문 보기 →</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {shown < items.length && <button className="secondary" style={{ marginTop: 12 }} onClick={() => setShown(shown + 10)}>더 보기</button>}
    </section>
  );
}

export function PolicyListView({ list }: { list: PolicyList }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
      <ListSection title="주소지 정책" items={list.registered} />
      <ListSection title="사는 곳 정책" items={list.living} />
      <ListSection title="전국 정책" items={list.national} />
    </div>
  );
}
