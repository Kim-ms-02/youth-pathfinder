// Builds data/youth-centers.json from the Youth Center (온통청년) center API.
// Usage: npm run fetch-centers [-- --allow-partial]
// Stops without writing when the number of centers received differs from the total the API reports.
// With --allow-partial it writes what it received and records the shortfall in the file.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { YouthCenter } from "../src/lib/plan/plan.ts";
import { todayInKorea } from "./gov24.ts";

const ROOT = join(import.meta.dirname, "..");
const OUTPUT = join(ROOT, "data/youth-centers.json");
const ENDPOINT = "https://www.youthcenter.go.kr/go/ythip/getSpace";
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
// Shown when no center is listed near someone. Checked on 2026-12-18.
const FINDER_URL = "https://www.youthcenter.go.kr/youthApply/ythCenter/ythCenterMain";

type CenterRow = Record<string, string | null | undefined>;

function readKey(): string {
  const key = process.env.YOUTHCENTER_CENTER_API_KEY?.trim();
  if (!key) throw new Error("YOUTHCENTER_CENTER_API_KEY is missing in .env.local");
  return key;
}

const clean = (value: string | null | undefined) => {
  const trimmed = String(value ?? "").replace(/\s+/g, " ").trim();
  return trimmed === "" ? null : trimmed;
};

// Errors must not contain the request URL, because it carries the key.
async function fetchAll(key: string): Promise<{ rows: CenterRow[]; total: number }> {
  const rows: CenterRow[] = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = new URL(ENDPOINT);
    url.searchParams.set("apiKeyNm", key);
    url.searchParams.set("pageNum", String(page));
    url.searchParams.set("pageSize", String(PAGE_SIZE));
    url.searchParams.set("rtnType", "json");
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`page ${page}: HTTP ${response.status}`);
    const body = (await response.json()) as {
      resultCode?: number;
      result?: { pagging?: { totCount?: number }; youthPolicyList?: CenterRow[] };
    };
    if (body.resultCode !== 200) throw new Error(`page ${page}: result code ${String(body.resultCode)}`);
    total = body.result?.pagging?.totCount ?? 0;
    const list = body.result?.youthPolicyList ?? [];
    if (list.length === 0) break;
    rows.push(...list);
    if (rows.length >= total) break;
  }
  return { rows, total };
}

function toCenter(row: CenterRow): YouthCenter {
  const id = clean(row["cntrSn"]);
  const name = clean(row["cntrNm"]);
  const sido = clean(row["stdgCtpvCdNm"]);
  if (!id || !name || !sido) throw new Error(`center ${id ?? "?"}: missing number, name or province`);
  const url = clean(row["cntrUrlAddr"]);
  // The place list in data/policy-list.json names cities, not their districts ("고양시", not "고양시 덕양구"),
  // and Sejong has no districts.
  const district = clean(row["stdgSggCdNm"]);
  const sigungu = !district || district === sido ? null : (district.split(" ")[0] ?? district);
  return {
    id,
    name,
    address: [clean(row["cntrAddr"]), clean(row["cntrDaddr"])].filter(Boolean).join(" "),
    phone: clean(row["cntrTelno"]),
    url: url && /^https?:\/\//.test(url) ? url : null,
    sido,
    sigungu,
  };
}

async function main(): Promise<void> {
  const { rows, total } = await fetchAll(readKey());
  const distinct = new Set(rows.map((row) => clean(row["cntrSn"])));
  const partial = rows.length !== total;
  if (partial && !process.argv.includes("--allow-partial")) {
    throw new Error(
      `received ${rows.length} rows (${distinct.size} distinct centers) but the API reports ${total}. Nothing was written.`,
    );
  }
  const byId = new Map(rows.map((row) => toCenter(row)).map((center) => [center.id, center]));
  const centers = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const shortfall = partial ? { receivedRows: rows.length, reportedTotal: total } : null;
  // One center per line keeps diffs readable.
  const lines = centers.map((center) => `    ${JSON.stringify(center)}`).join(",\n");
  writeFileSync(
    OUTPUT,
    `{\n  "snapshotDate": "${todayInKorea()}",\n  "finderUrl": "${FINDER_URL}",\n  "partial": ${JSON.stringify(shortfall)},\n  "centers": [\n${lines}\n  ]\n}\n`,
  );
  console.log(`centers: ${centers.length} (rows ${rows.length}, total ${total}${partial ? ", partial" : ""})`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
