// Shared helpers for the Gov24 public service API scripts.
export type ApiRow = Record<string, string | number | null>;

export const API_BASE = "https://api.odcloud.kr/api/gov24/v3";

export function readServiceKey(): string {
  const key = process.env.GOV24_SERVICE_KEY?.trim();
  if (!key) throw new Error("GOV24_SERVICE_KEY is missing in .env.local");
  return key.includes("%") ? decodeURIComponent(key) : key;
}

export function text(row: ApiRow, field: string): string | null {
  const value = String(row[field] ?? "").trim();
  return value === "" ? null : value;
}

export function todayInKorea(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
}
