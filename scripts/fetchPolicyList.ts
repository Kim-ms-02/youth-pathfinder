// Builds data/policy-list.json, the link-only list, from the Gov24 public service API.
// Usage: npm run fetch-policy-list
// extraPurposes is written by hand in the output file and kept on every run.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildRegionIndex,
  isYouthPolicy,
  keepExtraPurposes,
  parseAgencyRegion,
  PURPOSE_FIELDS,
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

async function main(): Promise<void> {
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
  // One policy per line keeps diffs readable.
  const lines = keepExtraPurposes(previous, policies).map((policy) => `    ${JSON.stringify(policy)}`).join(",\n");
  writeFileSync(
    OUTPUT,
    `{\n  "snapshotDate": "${todayInKorea()}",\n  "regions": ${JSON.stringify(regions)},\n  "policies": [\n${lines}\n  ]\n}\n`,
  );
  console.log(`policies: ${policies.length} of ${services.length}, region unknown (left out): ${unknownRegion.length}`);
  if (unknownRegion.length > 0) console.log(unknownRegion.join("\n"));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
