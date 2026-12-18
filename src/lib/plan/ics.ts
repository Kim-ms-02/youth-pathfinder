import type { Period, PolicyWindow } from "../policy/window.ts";

export interface CalendarEvent {
  uid: string;
  title: string;
  /** Last day to apply, "YYYY-MM-DD" in Korean time. */
  date: string;
  /** Closing time on that day, "HH:MM". */
  time?: string;
  description: string;
  url?: string;
}

interface DeadlinePolicy {
  id: string;
  name: string;
  apply: { url: string | null; description?: string };
  window: PolicyWindow & { currentNotice?: Period };
}

// Deadlines still ahead: a fixed period or the notice that is open now.
export function deadlineEvents(policies: DeadlinePolicy[], today: string): CalendarEvent[] {
  return policies.flatMap(({ id, name, apply, window }) => {
    const period = window.kind === "fixed" ? window : window.kind === "byNotice" ? window.currentNotice : undefined;
    if (!period?.end || period.end < today) return [];
    return [{
      uid: `${id}-deadline`,
      title: `${name} 신청 마감`,
      date: period.end,
      time: period.endTime,
      description: apply.description ?? "",
      url: apply.url ?? undefined,
    }];
  });
}

const escapeText = (text: string) => text.replace(/[\\,;]/g, (char) => `\\${char}`).replace(/\r?\n/g, "\\n");

// Lines may be at most 75 bytes. Continuation lines start with a space.
function fold(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  for (const char of line) {
    const limit = parts.length === 0 ? 75 : 74;
    if (encoder.encode(current + char).length > limit) {
      parts.push(current);
      current = "";
    }
    current += char;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

const compact = (date: string) => date.replaceAll("-", "");

function dayAfter(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

// `stamp`: when the file was made, "YYYYMMDDTHHMMSSZ".
export function buildIcs(events: CalendarEvent[], stamp: string): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//youth-pathfinder//KO", "CALSCALE:GREGORIAN"];
  for (const event of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${event.uid}@youth-pathfinder`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(event.date)}`,
      `DTEND;VALUE=DATE:${compact(dayAfter(event.date))}`,
      `SUMMARY:${escapeText(event.time ? `${event.title} (${event.time}까지)` : event.title)}`,
      `DESCRIPTION:${escapeText(event.description)}`,
      ...(event.url ? [`URL:${event.url}`] : []),
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeText(event.title)}`,
      "TRIGGER:-P1D",
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
