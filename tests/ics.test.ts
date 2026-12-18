import { describe, expect, it } from "vitest";
import { buildIcs, deadlineEvents } from "../src/lib/plan/ics";
import type { PolicyWindow } from "../src/lib/policy/window";

const STAMP = "20261218T000000Z";

describe("buildIcs", () => {
  const event = { uid: "p1-deadline", title: "청년월세 지원 신청 마감", date: "2026-12-24", time: "16:00", description: "복지로에서 신청", url: "https://example.go.kr/apply" };

  it("writes an all-day event on the last day, with the closing time in the title, and a reminder a day before", () => {
    const text = buildIcs([event], STAMP);
    expect(text.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(text).toContain("DTSTART;VALUE=DATE:20261224\r\n");
    expect(text).toContain("DTEND;VALUE=DATE:20261225\r\n");
    expect(text).toContain("SUMMARY:청년월세 지원 신청 마감 (16:00까지)\r\n");
    expect(text).toContain("TRIGGER:-P1D\r\n");
    expect(text).toContain("URL:https://example.go.kr/apply\r\n");
    expect(text.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("escapes commas, semicolons and line breaks", () => {
    const text = buildIcs([{ ...event, time: undefined, description: "서류: 통장, 계약서; 확인\n방문" }], STAMP);
    expect(text).toContain("DESCRIPTION:서류: 통장\\, 계약서\\; 확인\\n방문\r\n");
    expect(text).toContain("SUMMARY:청년월세 지원 신청 마감\r\n");
  });

  it("folds lines longer than 75 bytes without splitting a Korean character", () => {
    const text = buildIcs([{ ...event, description: "가".repeat(60) }], STAMP);
    for (const line of text.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = text.replace(/\r\n /g, "");
    expect(unfolded).toContain(`DESCRIPTION:${"가".repeat(60)}\r\n`);
  });

  it("moves to the next month and year for the day after", () => {
    expect(buildIcs([{ ...event, date: "2026-12-31" }], STAMP)).toContain("DTEND;VALUE=DATE:20270101\r\n");
  });
});

describe("deadlineEvents", () => {
  const today = "2026-12-18";
  const policy = (id: string, window: PolicyWindow) => ({ id, name: id, apply: { url: null, description: "방문 신청" }, window });

  it("adds deadlines that have not passed, from fixed periods and open notices", () => {
    const events = deadlineEvents([
      policy("fixed", { kind: "fixed", start: "2026-12-01", end: "2026-12-30", endTime: "18:00", lastPeriod: null, nextExpected: null }),
      policy("notice", { kind: "byNotice", lastPeriod: null, nextExpected: null, currentNotice: { start: "2026-12-10", end: "2026-12-22" } }),
      policy("past", { kind: "fixed", start: "2026-03-01", end: "2026-05-29", lastPeriod: null, nextExpected: null }),
      policy("always", { kind: "always", lastPeriod: null, nextExpected: null }),
    ], today);
    expect(events.map(({ uid, date, time }) => [uid, date, time])).toEqual([
      ["fixed-deadline", "2026-12-30", "18:00"],
      ["notice-deadline", "2026-12-22", undefined],
    ]);
  });
});
