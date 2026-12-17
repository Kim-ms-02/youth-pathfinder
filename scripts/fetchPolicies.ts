// Builds the data/policies.json draft from the Gov24 public service API.
// Usage: npm run fetch-policies [-- --accept=ID,ID]
// Curated values are never overwritten. When the source text of an existing
// policy changes, it is only reported; pass --accept after re-checking it.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Purpose = "housing" | "job";
type Region = "national" | "sejong";
type ApiRow = Record<string, string | number | null>;

interface Selection {
  id: string;
  purpose: Purpose;
  region: Region;
  applyUrl?: string;
}

interface PolicyDraft {
  id: string;
  api: { updatedAt: string; textHash: string };
  [field: string]: unknown;
}

interface Snapshot {
  snapshotDate: string;
  policies: PolicyDraft[];
}

const ROOT = join(import.meta.dirname, "..");
const OUTPUT = join(ROOT, "data/policies.json");
const RAW_DIR = join(ROOT, "runs/raw");
const API_BASE = "https://api.odcloud.kr/api/gov24/v3";
const LH_RENTAL_NOTICES =
  "https://apply.lh.or.kr/lhapply/apply/wt/wrtanc/selectWrtancList.do?mi=1026";

// Keep in sync with docs/spec/data.md section 4.
const SELECTIONS: Selection[] = [
  { id: "161300000099", purpose: "housing", region: "national" },
  { id: "999000000025", purpose: "housing", region: "national" },
  { id: "161300000076", purpose: "housing", region: "national" },
  { id: "569000000375", purpose: "housing", region: "sejong" },
  { id: "999000000026", purpose: "housing", region: "national" },
  { id: "999000000021", purpose: "housing", region: "national" },
  { id: "999000000022", purpose: "housing", region: "national" },
  { id: "161300000088", purpose: "housing", region: "national" },
  { id: "161300000101", purpose: "housing", region: "national", applyUrl: LH_RENTAL_NOTICES },
  { id: "569000000390", purpose: "job", region: "sejong" },
  { id: "569000000391", purpose: "job", region: "sejong" },
  { id: "569000000346", purpose: "job", region: "sejong" },
  { id: "149200005007", purpose: "job", region: "national" },
  { id: "149200000026", purpose: "job", region: "national" },
  { id: "149200005006", purpose: "job", region: "national" },
  { id: "149200005023", purpose: "job", region: "national" },
  { id: "149200005033", purpose: "job", region: "national" },
  { id: "174100000088", purpose: "job", region: "national" },
  { id: "134200000046", purpose: "job", region: "national" },
];

// Fields whose change means the curated rule must be checked again.
const WATCHED_FIELDS = [
  "지원대상", "선정기준", "지원내용", "신청기한", "신청방법", "구비서류", "온라인신청사이트URL",
];

function readServiceKey(): string {
  const key = process.env.GOV24_SERVICE_KEY?.trim();
  if (!key) throw new Error("GOV24_SERVICE_KEY is missing in .env.local");
  return key.includes("%") ? decodeURIComponent(key) : key;
}

// Errors must not contain the request URL, because it carries the key.
async function fetchRow(endpoint: string, id: string, key: string): Promise<ApiRow> {
  const url = new URL(`${API_BASE}/${endpoint}`);
  url.searchParams.set("cond[서비스ID::EQ]", id);
  url.searchParams.set("serviceKey", key);
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${endpoint} ${id}: HTTP ${response.status}`);
  const body = (await response.json()) as { data?: ApiRow[] };
  const row = body.data?.[0];
  if (body.data?.length !== 1 || !row || row["서비스ID"] !== id) {
    throw new Error(`${endpoint} ${id}: expected exactly one row`);
  }
  return row;
}

function text(row: ApiRow, field: string): string | null {
  const value = String(row[field] ?? "").trim();
  return value === "" ? null : value;
}

function hashText(row: ApiRow): string {
  const watched = WATCHED_FIELDS.map((field) => text(row, field));
  return createHash("sha256").update(JSON.stringify(watched)).digest("hex").slice(0, 16);
}

function todayInKorea(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
}

function toDraft(selection: Selection, list: ApiRow, detail: ApiRow, today: string): PolicyDraft {
  return {
    id: selection.id,
    name: text(detail, "서비스명"),
    agency: text(detail, "소관기관명"),
    summary: text(list, "서비스목적요약"),
    purposes: [selection.purpose],
    region: selection.region,
    rule: null,
    checkBeforeApply: null,
    window: null,
    apply: {
      url: selection.applyUrl ?? text(detail, "온라인신청사이트URL"),
      methods: null,
      description: null,
      place: null,
      linkCheck: null,
    },
    documents: null,
    exclusiveWith: null,
    sources: [{ type: "api", url: text(list, "상세조회URL"), checkedAt: today }],
    notes: [],
    reviewed: false,
    api: { updatedAt: text(detail, "수정일시") ?? "", textHash: hashText(detail) },
  };
}

async function main(): Promise<void> {
  const accepted = new Set(
    process.argv.find((arg) => arg.startsWith("--accept="))?.slice("--accept=".length).split(","),
  );
  const key = readServiceKey();
  const today = todayInKorea();
  const previous: Snapshot | null = existsSync(OUTPUT)
    ? (JSON.parse(readFileSync(OUTPUT, "utf8")) as Snapshot)
    : null;
  const previousById = new Map(previous?.policies.map((policy) => [policy.id, policy]));
  mkdirSync(RAW_DIR, { recursive: true });

  const policies: PolicyDraft[] = [];
  const added: string[] = [];
  const changed: string[] = [];
  for (const selection of SELECTIONS) {
    const list = await fetchRow("serviceList", selection.id, key);
    const detail = await fetchRow("serviceDetail", selection.id, key);
    writeFileSync(join(RAW_DIR, `${selection.id}.json`), JSON.stringify({ list, detail }, null, 2));

    const draft = toDraft(selection, list, detail, today);
    const existing = previousById.get(selection.id);
    if (!existing) {
      policies.push(draft);
      added.push(selection.id);
    } else if (existing.api.textHash === draft.api.textHash) {
      policies.push(existing);
    } else if (accepted.has(selection.id)) {
      policies.push({ ...existing, api: draft.api });
    } else {
      policies.push(existing);
      changed.push(`${selection.id} ${String(existing["name"])}`);
    }
  }

  const selectedIds = new Set(SELECTIONS.map((selection) => selection.id));
  const dropped = [...previousById.keys()].filter((id) => !selectedIds.has(id));
  if (dropped.length > 0) {
    throw new Error(`Not in SELECTIONS, remove by hand first: ${dropped.join(", ")}`);
  }

  // The date shown to users moves only when every source text is accounted for.
  const snapshotDate = changed.length > 0 && previous ? previous.snapshotDate : today;
  writeFileSync(OUTPUT, `${JSON.stringify({ snapshotDate, policies }, null, 2)}\n`);
  console.log(`policies: ${policies.length}, added: ${added.length}, snapshotDate: ${snapshotDate}`);
  if (changed.length > 0) console.log(`Source text changed, re-check:\n${changed.join("\n")}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
