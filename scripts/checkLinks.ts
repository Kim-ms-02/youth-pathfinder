// Checks that application, source and document links still answer. Writes a report under runs/links/.
// It never marks a link as confirmed in the data: that is done only after a person opens it.
// Usage: npm run check-links
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

interface LinkUse {
  url: string;
  uses: string[];
}

interface LinkReport extends LinkUse {
  status: number | null;
  finalUrl: string | null;
  verdict: "ok" | "redirected" | "broken" | "error";
  error?: string;
}

const policies = JSON.parse(readFileSync("data/policies.json", "utf8")).policies as {
  id: string; name: string; apply: { url: string | null; altLinks?: { label: string; url: string }[] }; sources: { type: string; url: string }[];
}[];
const documents = JSON.parse(readFileSync("data/documents.json", "utf8")).documents as { id: string; name: string; url: string | null }[];

const links = new Map<string, string[]>();
const add = (url: string | null, use: string) => {
  if (url) links.set(url, [...(links.get(url) ?? []), use]);
};
for (const policy of policies) {
  add(policy.apply.url, `${policy.name} 신청`);
  for (const link of policy.apply.altLinks ?? []) add(link.url, `${policy.name} 신청(${link.label})`);
  for (const source of policy.sources) add(source.url, `${policy.name} 출처(${source.type})`);
}
for (const document of documents) add(document.url, `서류 ${document.name} 발급`);

// A generic client name, nothing about the person running it.
const HEADERS = { "user-agent": "Mozilla/5.0 (link checker)", accept: "text/html,application/xhtml+xml,*/*" };

async function check(url: string): Promise<Omit<LinkReport, keyof LinkUse>> {
  try {
    const response = await fetch(url, { headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(20_000) });
    await response.body?.cancel();
    const moved = response.redirected && new URL(response.url).pathname !== new URL(url).pathname;
    return {
      status: response.status,
      finalUrl: response.url,
      verdict: response.status >= 400 ? "broken" : moved ? "redirected" : "ok",
    };
  } catch (error) {
    return { status: null, finalUrl: null, verdict: "error", error: error instanceof Error ? error.name : "unknown" };
  }
}

const reports: LinkReport[] = [];
const queue = [...links.entries()];
// A few at a time, to go easy on public sites.
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [url, uses] = next;
    reports.push({ url, uses, ...(await check(url)) });
  }
}));
reports.sort((a, b) => a.verdict.localeCompare(b.verdict) || a.url.localeCompare(b.url));

// Korean time. The file name carries the time too, so two runs on the same day keep both reports.
const korean = new Date(Date.now() + 9 * 3600_000).toISOString();
const checkedAt = korean.slice(0, 10);
mkdirSync("runs/links", { recursive: true });
const file = `runs/links/${checkedAt}T${korean.slice(11, 13)}${korean.slice(14, 16)}.json`;
writeFileSync(file, `${JSON.stringify({ checkedAt, reports }, null, 2)}\n`);

const count = (verdict: LinkReport["verdict"]) => reports.filter((report) => report.verdict === verdict).length;
console.log(`링크 ${reports.length}개: 응답함 ${count("ok")}, 다른 주소로 옮겨짐 ${count("redirected")}, 끊김 ${count("broken")}, 접속 실패 ${count("error")}`);
for (const report of reports.filter(({ verdict }) => verdict !== "ok")) {
  console.log(`- [${report.verdict}] ${report.status ?? report.error} ${report.url}\n  ${report.uses.join(", ")}${report.finalUrl && report.finalUrl !== report.url ? `\n  → ${report.finalUrl}` : ""}`);
}
console.log("응답했다고 신청 화면이 맞다는 뜻은 아니에요. 합격 판정은 직접 열어 본 결과로 해요.");
console.log(`기록: ${file}`);
