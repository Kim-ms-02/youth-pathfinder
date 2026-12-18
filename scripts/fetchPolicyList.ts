// Builds data/policy-list.json, the link-only list, from the Gov24 public service API,
// then adds Sejong and national policies from the Youth Center (온통청년) API that Gov24 lacks.
// Usage: npm run fetch-policy-list            (both sources)
//        npm run fetch-policy-list -- --youth-center-only   (keeps the Gov24 part of the current file)
// extraPurposes is written by hand in the output file and kept on every run.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildRegionIndex,
  isListedAlready,
  isYouthPolicy,
  keepExtraPurposes,
  parseAgencyRegion,
  PURPOSE_FIELDS,
  youthCenterField,
  youthCenterPeriod,
  youthCenterRegion,
  type ListedPolicy,
} from "../src/lib/policy/policyList.ts";
import { API_BASE, readServiceKey, text, todayInKorea, type ApiRow } from "./gov24.ts";

const ROOT = join(import.meta.dirname, "..");
const OUTPUT = join(ROOT, "data/policy-list.json");
const PAGE_SIZE = 1000;

// Reviewed by hand, national and Sejong only. Other regions are filtered by rule alone.
const EXCLUDED_IDS = new Set([
  // New applications ended
  "SD0000011848", // 청년내일채움공제
  // For farm or fishery businesses, or youth is only one of many groups
  "154300000329", // 식생활교육 지원
  "154300000330", // 바른 식생활교육 지원(지자체사업)
  "119200000194", // 수산자원보호 직접지불제
  "154300000409", // 기본형 공익직접지불금 지원
  "154300000022", // 농업 경영·기술 심층컨설팅
  "999000000056", // 한-뉴질랜드 FTA 수산협력사업
  "SD0000003485", // 농업종합자금 지원 (원예, 축산, 가공사업 등)
  "SD0000010100", // 과원규모화
  "B55214900004", // 농지 임대 수탁 지원
  "B55214900005", // 농지 매입 비축 지원
  "B55284500010", // 농식품바우처 지원
  // For children, organisations or group visits rather than individual young adults
  "WII000000230", // 다문화·탈북학생 멘토링
  "B55139800010", // 전기안전교육
  "B37003100005", // 스포츠과학분야 견학 프로그램
  "B55207000006", // 발전소 시설 견학(일산)
  "B55136400002", // 엑스사이언스 프로그램
  "SD0000012652", // 사회적 약자의 지재권 보호 지원
  "142000000085", // 중소기업 인식개선 교육 등
  "SSI000000020", // 한부모가족 아동양육비 지원
  "WII000001550", // 청소년한부모 아동양육 및 자립지원
  "135200005039", // 자립지원 전담기관 운영
  "999000000044", // 지역사회서비스 청년사업단
  "SD0000010494", // 대학의 장애학생지원센터 운영지원
  "GMW000000140", // 정신건강복지센터 운영 지원
  // Same programme as the Sejong item in data/policies.json
  "161300000103", // 국토교통부 전세보증금반환보증 보증료 지원
]);

// Errors must not contain the request URL, because it carries the key.
async function fetchAll(endpoint: string, key: string): Promise<ApiRow[]> {
  const rows: ApiRow[] = [];
  for (let page = 1; ; page++) {
    const url = new URL(`${API_BASE}/${endpoint}`);
    url.searchParams.set("page", String(page));
    url.searchParams.set("perPage", String(PAGE_SIZE));
    url.searchParams.set("serviceKey", key);
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`${endpoint} page ${page}: HTTP ${response.status}`);
    const body = (await response.json()) as { data?: ApiRow[]; totalCount?: number };
    if (!body.data?.length || !body.totalCount) throw new Error(`${endpoint} page ${page}: no data`);
    rows.push(...body.data);
    if (rows.length >= body.totalCount) break;
  }
  if (new Set(rows.map((row) => row["서비스ID"])).size !== rows.length) throw new Error(`${endpoint}: duplicate IDs`);
  return rows;
}

function age(row: ApiRow, field: string): number | null {
  const value = row[field];
  return value === null || value === undefined || value === "" ? null : Number(value);
}

const YOUTH_CENTER_ENDPOINT = "https://www.youthcenter.go.kr/go/ythip/getPlcy";
const YOUTH_CENTER_DETAIL = "https://www.youthcenter.go.kr/youthPolicy/ythPlcyTotalSearch/ythPlcyDetail/";
type YouthRow = Record<string, string | null | undefined>;

// Errors must not contain the request URL, because it carries the key. Stops unless every policy arrives.
async function fetchYouthCenterRows(): Promise<YouthRow[]> {
  const key = process.env.YOUTHCENTER_API_KEY?.trim();
  if (!key) throw new Error("YOUTHCENTER_API_KEY is missing in .env.local");
  const rows: YouthRow[] = [];
  let total = 0;
  for (let page = 1; page <= 200; page++) {
    const url = new URL(YOUTH_CENTER_ENDPOINT);
    url.searchParams.set("apiKeyNm", key);
    url.searchParams.set("pageNum", String(page));
    url.searchParams.set("pageSize", "100");
    url.searchParams.set("rtnType", "json");
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`youth center page ${page}: HTTP ${response.status}`);
    const body = (await response.json()) as { result?: { pagging?: { totCount?: number }; youthPolicyList?: YouthRow[] } };
    total = body.result?.pagging?.totCount ?? 0;
    const list = body.result?.youthPolicyList ?? [];
    if (list.length === 0) break;
    rows.push(...list);
    if (rows.length >= total) break;
  }
  const distinct = new Set(rows.map((row) => row["plcyNo"])).size;
  if (rows.length !== total || distinct !== total) {
    throw new Error(`youth center: received ${rows.length} rows (${distinct} distinct) but the API reports ${total}`);
  }
  return rows;
}

const youthText = (row: YouthRow, field: string) => {
  const value = String(row[field] ?? "").replace(/\s+/g, " ").trim();
  return value === "" ? null : value;
};

// The judged policies in data/policies.json are shown above the list, so they match by name in every region.
function judgedNames(): { name: string }[] {
  return (JSON.parse(readFileSync(join(ROOT, "data/policies.json"), "utf8")) as { policies: { name: string }[] }).policies;
}

function youthCenterPolicies(rows: YouthRow[], listed: ListedPolicy[]): ListedPolicy[] {
  const judged = judgedNames();
  const allProvinces = [
    ...new Set(rows.flatMap((row) => (youthText(row, "zipCd") ?? "").split(",").filter(Boolean).map((code) => code.trim().slice(0, 2)))),
  ];
  const added: ListedPolicy[] = [];
  for (const row of rows) {
    const name = youthText(row, "plcyNm");
    const number = youthText(row, "plcyNo");
    if (!name || !number) continue;
    const institutions = ["rgtrInstCdNm", "rgtrUpInstCdNm", "rgtrHghrkInstCdNm", "sprvsnInstCdNm", "operInstCdNm"]
      .map((field) => youthText(row, field))
      .filter((value): value is string => value !== null);
    const region = youthCenterRegion({ zipCd: youthText(row, "zipCd") ?? "", institutions }, allProvinces);
    const field = youthCenterField(youthText(row, "lclsfNm") ?? "", youthText(row, "mclsfNm") ?? "");
    if (!region || !field) continue;
    const candidate = { name, region };
    if (isListedAlready(candidate, [...listed, ...added], judged)) continue;
    const agencyName = youthText(row, "sprvsnInstCdNm") ?? youthText(row, "rgtrInstCdNm") ?? "";
    const agency = region.scope === "local" && !agencyName.includes("세종") ? `세종특별자치시 ${agencyName}`.trim() : agencyName;
    const updatedAt = (youthText(row, "lastMdfcnDt") ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(updatedAt)) throw new Error(`${number}: unexpected update time`);
    added.push({
      id: `YC${number}`,
      name,
      summary: youthText(row, "plcyExplnCn"),
      agency,
      field,
      region,
      url: `${YOUTH_CENTER_DETAIL}${number}`,
      deadline: youthCenterPeriod(youthText(row, "aplyYmd") ?? ""),
      updatedAt,
      source: "youthCenter",
    });
  }
  return added.sort((a, b) => (a.id < b.id ? -1 : 1));
}

function writeList(snapshotDate: string, youthCenterDate: string, regions: Record<string, string[]>, policies: ListedPolicy[]) {
  // One policy per line keeps diffs readable.
  const lines = policies.map((policy) => `    ${JSON.stringify(policy)}`).join(",\n");
  writeFileSync(
    OUTPUT,
    `{\n  "snapshotDate": "${snapshotDate}",\n  "youthCenterSnapshotDate": "${youthCenterDate}",\n  "regions": ${JSON.stringify(regions)},\n  "policies": [\n${lines}\n  ]\n}\n`,
  );
}

// Keeps the Gov24 part of the current file and replaces only the Youth Center part.
async function addYouthCenterOnly(): Promise<void> {
  const current = JSON.parse(readFileSync(OUTPUT, "utf8")) as {
    snapshotDate: string; regions: Record<string, string[]>; policies: ListedPolicy[];
  };
  const gov24 = current.policies.filter((policy) => policy.source !== "youthCenter");
  const added = youthCenterPolicies(await fetchYouthCenterRows(), gov24);
  writeList(current.snapshotDate, todayInKorea(), current.regions, [...gov24, ...added]);
  const count = (scope: string) => added.filter(({ region }) => region.scope === scope).length;
  console.log(`youth center policies added: ${added.length} (Sejong ${count("local")}, national ${count("national")})`);
}

async function main(): Promise<void> {
  if (process.argv.includes("--youth-center-only")) {
    await addYouthCenterOnly();
    return;
  }
  const key = readServiceKey();
  const services = await fetchAll("serviceList", key);
  const conditions = new Map((await fetchAll("supportConditions", key)).map((row) => [row["서비스ID"], row]));
  const detailed = JSON.parse(readFileSync(join(ROOT, "data/policies.json"), "utf8")) as { policies: { id: string }[] };
  const detailedIds = new Set(detailed.policies.map((policy) => policy.id));

  const agencies = (type: string) => [
    ...new Set(services.filter((row) => row["소관기관유형"] === type).map((row) => String(row["소관기관명"]))),
  ];
  const index = buildRegionIndex(agencies("광역시도"), agencies("시군구"));
  const knownFields = new Set<string>(Object.values(PURPOSE_FIELDS).flat());

  const policies: ListedPolicy[] = [];
  const unknownRegion: string[] = [];
  for (const row of services) {
    const id = String(row["서비스ID"]);
    const condition = conditions.get(id);
    if (!condition) throw new Error(`${id}: no support conditions`);
    const name = text(row, "서비스명") ?? "";
    const isYouth = isYouthPolicy({
      name,
      text: ["서비스목적요약", "지원대상", "선정기준"].map((field) => text(row, field) ?? "").join(" "),
      userType: text(row, "사용자구분") ?? "",
      minAge: age(condition, "JA0110"),
      maxAge: age(condition, "JA0111"),
    });
    if (!isYouth || detailedIds.has(id) || EXCLUDED_IDS.has(id)) continue;

    const agency = text(row, "소관기관명") ?? "";
    const region = parseAgencyRegion(agency, text(row, "소관기관유형") ?? "", index);
    if (!region) {
      unknownRegion.push(`${id} ${agency}`);
      continue;
    }
    const field = text(row, "서비스분야") ?? "";
    const url = text(row, "상세조회URL") ?? "";
    if (!knownFields.has(field)) throw new Error(`${id}: unknown service field ${field}`);
    if (new URL(url).hostname !== "plus.gov.kr") throw new Error(`${id}: unexpected link host`);
    // "20261026152503" becomes "2026-10-26", the date shown next to each policy.
    const updatedAt = text(row, "수정일시")?.replace(/^(\d{4})(\d{2})(\d{2})\d{6}$/, "$1-$2-$3") ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(updatedAt)) throw new Error(`${id}: unexpected update time`);
    const deadline = text(row, "신청기한");
    if (!deadline) throw new Error(`${id}: no deadline text`);
    policies.push({ id, name, summary: text(row, "서비스목적요약"), agency, field, region, url, deadline, updatedAt });
  }
  policies.sort((a, b) => (a.id < b.id ? -1 : 1));

  const regions = Object.fromEntries(
    [...index.sigungusBySido].map(([sido, sigungus]) => [sido, sigungus.sort((a, b) => a.localeCompare(b, "ko"))]),
  );
  const previous = existsSync(OUTPUT)
    ? (JSON.parse(readFileSync(OUTPUT, "utf8")) as { policies: ListedPolicy[] }).policies
    : [];
  const gov24 = keepExtraPurposes(previous, policies);
  const added = youthCenterPolicies(await fetchYouthCenterRows(), gov24);
  writeList(todayInKorea(), todayInKorea(), regions, [...gov24, ...added]);
  console.log(`policies: ${policies.length} of ${services.length}, region unknown (left out): ${unknownRegion.length}`);
  console.log(`youth center policies added: ${added.length}`);
  if (unknownRegion.length > 0) console.log(unknownRegion.join("\n"));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
