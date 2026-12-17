// Rules for the link-only policy list (data/policy-list.json). Nothing here judges eligibility.
export const PURPOSE_FIELDS = {
  housing: ["주거·자립"],
  job: ["고용·창업"],
  education: ["보육·교육"],
  financeLiving: ["생활안정"],
  culture: ["문화·환경"],
  health: ["보건·의료"],
  welfareLegal: ["행정·안전", "보호·돌봄", "임신·출산"],
  farmingFishing: ["농림축산어업"],
} as const;

export const PURPOSE_LABELS: Record<keyof typeof PURPOSE_FIELDS, string> = {
  housing: "주거",
  job: "취업",
  education: "교육·자격증",
  financeLiving: "금융·생활",
  culture: "문화",
  health: "건강",
  welfareLegal: "복지·법률",
  farmingFishing: "농어업",
};

export interface Place {
  sido: string;
  sigungu: string | null;
}

export type PolicyRegion = { scope: "national" } | ({ scope: "local" } & Place);

export interface UserRegions {
  registered?: Place;
  living?: Place;
}

export interface RegionIndex {
  sidos: string[];
  sigungusBySido: Map<string, string[]>;
  sidosBySigungu: Map<string, string[]>;
}

// "광주" and "세종" are left out: agencies in Gyeonggi and Seoul use those names too.
const SHORT_SIDO: Record<string, string> = {
  서울: "서울특별시", 부산: "부산광역시", 대구: "대구광역시", 인천: "인천광역시",
  대전: "대전광역시", 울산: "울산광역시", 경기: "경기도", 강원: "강원특별자치도",
  충북: "충청북도", 충남: "충청남도", 전북: "전북특별자치도", 전남: "전남광주통합특별시",
  경북: "경상북도", 경남: "경상남도", 제주: "제주특별자치도",
};
// Names people type, including the ones used before the 2026 Jeonnam-Gwangju merger.
const TYPED_SIDO: Record<string, string> = {
  ...SHORT_SIDO,
  서울시: "서울특별시", 부산시: "부산광역시", 대구시: "대구광역시", 인천시: "인천광역시",
  대전시: "대전광역시", 울산시: "울산광역시", 세종: "세종특별자치시", 세종시: "세종특별자치시",
  강원도: "강원특별자치도", 전라북도: "전북특별자치도", 전북도: "전북특별자치도",
  제주도: "제주특별자치도", 충북도: "충청북도", 충남도: "충청남도", 경북도: "경상북도", 경남도: "경상남도",
  광주: "전남광주통합특별시", 광주광역시: "전남광주통합특별시", 전남도: "전남광주통합특별시",
  전라남도: "전남광주통합특별시", 전남광주: "전남광주통합특별시",
};
const AMBIGUOUS_STEMS = new Set(["광주"]);

export function buildRegionIndex(sidos: string[], sigunguAgencies: string[]): RegionIndex {
  const sigungusBySido = new Map<string, string[]>(sidos.map((sido) => [sido, []]));
  const sidosBySigungu = new Map<string, string[]>();
  for (const agency of new Set(sigunguAgencies)) {
    const [sido, sigungu, ...rest] = agency.split(" ");
    const siblings = sido === undefined ? undefined : sigungusBySido.get(sido);
    if (!sido || !sigungu || rest.length > 0 || !siblings) throw new Error(`Unexpected agency name: ${agency}`);
    siblings.push(sigungu);
    sidosBySigungu.set(sigungu, [...(sidosBySigungu.get(sigungu) ?? []), sido]);
  }
  return { sidos, sigungusBySido, sidosBySigungu };
}

// Returns null when the name does not settle the region. Callers must not guess.
export function parseAgencyRegion(agency: string, agencyType: string, index: RegionIndex): PolicyRegion | null {
  if (agencyType === "중앙행정기관" || agencyType === "공공기관") return { scope: "national" };
  const name = agency.replace(/^(재단법인|\(재\)|\(주\))\s*/, "");
  const local = (sido: string, sigungu: string | null): PolicyRegion => ({ scope: "local", sido, sigungu });
  const within = (sido: string, rest: string) =>
    local(sido, index.sigungusBySido.get(sido)?.find((sigungu) => rest.trimStart().startsWith(sigungu)) ?? null);

  const fullSido = index.sidos.find((sido) => name.startsWith(sido));
  if (fullSido) return within(fullSido, name.slice(fullSido.length));

  const bySigungu = findUnique(index, (sigungu) => name.startsWith(sigungu));
  if (bySigungu) return local(bySigungu.sido, bySigungu.sigungu);

  const short = Object.keys(SHORT_SIDO).find((alias) => name.startsWith(alias));
  const shortSido = short && SHORT_SIDO[short];
  if (short && shortSido) return within(shortSido, name.slice(short.length));

  const byStem = findUnique(index, (sigungu) => {
    const stem = sigungu.slice(0, -1);
    return stem.length >= 2 && !AMBIGUOUS_STEMS.has(stem) && name.startsWith(stem);
  });
  return byStem ? local(byStem.sido, byStem.sigungu) : null;
}

// Reads a typed place such as "전남 순천" or "천안". Returns null when it could mean several places.
export function resolvePlace(input: string, index: RegionIndex): Place | null {
  const [first = "", second] = input.trim().split(/\s+/);
  const sido = index.sidos.includes(first) ? first : TYPED_SIDO[first];
  const isNamed = (sigungu: string, typed: string) =>
    sigungu === typed || (typed.length >= 2 && sigungu.slice(0, -1) === typed);
  if (sido) {
    const matches = second ? (index.sigungusBySido.get(sido) ?? []).filter((name) => isNamed(name, second)) : [];
    return { sido, sigungu: matches.length === 1 ? (matches[0] ?? null) : null };
  }
  // "광주시" alone may be the city in Gyeonggi or the former metropolitan city.
  if (AMBIGUOUS_STEMS.has(first.replace(/시$/, ""))) return null;
  return findUnique(index, (sigungu) => isNamed(sigungu, first)) ?? null;
}

function findUnique(index: RegionIndex, matches: (sigungu: string) => boolean) {
  const found = [...index.sidosBySigungu].flatMap(([sigungu, sidos]) =>
    matches(sigungu) ? sidos.map((sido) => ({ sido, sigungu })) : [],
  );
  return found.length === 1 ? found[0] : undefined;
}

export interface YouthCheckInput {
  name: string;
  text: string;
  userType: string;
  minAge: number | null;
  maxAge: number | null;
}

const YOUTH_WORDS = /청년|대학생|대학원생|취업준비생|사회초년생|미취업|졸업예정/;

export function isYouthPolicy({ name, text, userType, minAge, maxAge }: YouthCheckInput): boolean {
  if (!/개인|가구/.test(userType)) return false;
  if ((minAge ?? 0) > 34 || (maxAge ?? 120) < 19) return false;
  if (/변경신청|중지신청/.test(name)) return false;
  const youthBand = minAge !== null && maxAge !== null && minAge >= 15 && maxAge >= 24 && maxAge <= 40;
  return youthBand || YOUTH_WORDS.test(`${name} ${text}`);
}

export function isShownInRegion(region: PolicyRegion, user: UserRegions): boolean {
  if (region.scope === "national") return true;
  return [user.registered, user.living].some(
    (place) => place?.sido === region.sido && (region.sigungu === null || place.sigungu === region.sigungu),
  );
}

export interface ListedPolicy {
  id: string;
  name: string;
  summary: string | null;
  agency: string;
  field: string;
  region: PolicyRegion;
  url: string;
  /** Source wording, shown as is. */
  deadline: string;
  updatedAt: string;
  /** Purpose names added by hand, for policies people would also look for elsewhere. */
  extraPurposes?: string[];
}

// The source has no such field, so a new fetch must take it from the previous list.
export function keepExtraPurposes(previous: ListedPolicy[], fetched: ListedPolicy[]): ListedPolicy[] {
  const byId = new Map(
    previous.flatMap(({ id, extraPurposes }) => (extraPurposes ? [[id, extraPurposes] as const] : [])),
  );
  const fetchedIds = new Set(fetched.map(({ id }) => id));
  const lost = [...byId.keys()].filter((id) => !fetchedIds.has(id));
  if (lost.length > 0) throw new Error(`extraPurposes set but no longer listed, remove by hand first: ${lost.join(", ")}`);
  return fetched.map((policy) => {
    const extraPurposes = byId.get(policy.id);
    return extraPurposes ? { ...policy, extraPurposes } : policy;
  });
}

export interface ArrangedPolicy extends ListedPolicy {
  /** Shown with a "마감" label. */
  closed: boolean;
}

export interface ArrangedPolicyList {
  registered: ArrangedPolicy[];
  living: ArrangedPolicy[];
  national: ArrangedPolicy[];
}

// Words that mean more periods may follow, so a past date does not settle that it is closed.
const MORE_MAY_FOLLOW = /예정|미정|수시|연중|매월/;

// Returns the last day as "YYYY-MM-DD", or null unless the text clearly states when it ends.
export function findDeadlineEnd(deadline: string): string | null {
  // Text after "※" is a side note, not the period.
  const period = deadline.replace(/※[\s\S]*/, "");
  if (MORE_MAY_FOLLOW.test(period)) return null;
  const text = period
    .replace(/\([월화수목금토일]\)/g, "")
    .replace(/(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/g, "$1.$2.$3")
    .replace(/\d{1,2}:\d{2}|\d{1,2}시(?!까지)/g, "")
    .replace(/['‘’`]\s*(\d{2})(?=\s*[.년])/g, "20$1")
    .replace(/(?<!\d)(2\d)(?=년)/g, "20$1")
    .replace(/월\s*(말|초|중순|중)/g, "월")
    .replace(/\s+/g, "")
    .replace(/년|월|일|(?<=\d)[-/](?=\d)/g, ".")
    .replace(/\.+/g, ".");

  const range = /(?:(20\d{2})\D{0,9}?)?(?<!\d)(\d{1,2})(?:\.(\d{1,2}))?\.?~\.?(?:(20\d{2})\.)?(\d{1,2})(?!\d)(?:\.(\d{1,2})(?!\d))?/g;
  const ends: (string | null)[] = [];
  let year: string | undefined;
  let scanned = 0;
  for (const match of text.matchAll(range)) {
    const [whole, startYear, startMonth, startDay, endYear, endMonth, endDay] = match;
    year = startYear ?? text.slice(scanned, match.index).match(/20\d{2}(?!\d)/g)?.at(-1) ?? year;
    scanned = match.index + whole.length;
    // "3.9.~15" does not say whether 15 is a day or a month.
    const isUnclear = startDay !== undefined && endDay === undefined && endYear === undefined;
    const start = toDate(year, startMonth, startDay ?? "1");
    year = endYear ?? year;
    const end = isUnclear ? null : toDate(year, endMonth, endDay);
    ends.push(start && end && start <= end ? end : null);
  }
  if (!text.includes("~")) {
    const until = text.match(/(20\d{2})\.(\d{1,2})(?:\.(\d{1,2}))?\.?까지/);
    return until ? toDate(until[1], until[2], until[3]) : null;
  }
  // Every "~" must have been read, otherwise one period may still be open.
  if (ends.length !== text.split("~").length - 1 || ends.includes(null)) return null;
  return (ends as string[]).sort().at(-1) ?? null;
}

// Without a day, returns the last day of the month. Returns null for dates that do not exist.
function toDate(year?: string, month?: string, day?: string): string | null {
  if (!year || !month || Number(month) < 1 || Number(month) > 12) return null;
  const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  const date = day === undefined ? lastDay : Number(day);
  if (date < 1 || date > lastDay) return null;
  return `${year}-${month.padStart(2, "0")}-${String(date).padStart(2, "0")}`;
}

// A policy open to both places is listed once, under the registered address.
export function arrangePolicyList(
  policies: ListedPolicy[],
  purpose: keyof typeof PURPOSE_FIELDS,
  user: UserRegions,
  today: string,
): ArrangedPolicyList {
  const fields: readonly string[] = PURPOSE_FIELDS[purpose];
  const arranged: ArrangedPolicyList = { registered: [], living: [], national: [] };
  for (const listed of policies) {
    if (!fields.includes(listed.field) && !listed.extraPurposes?.includes(PURPOSE_LABELS[purpose])) continue;
    const end = findDeadlineEnd(listed.deadline);
    const policy = { ...listed, closed: end !== null && end < today };
    if (policy.region.scope === "national") arranged.national.push(policy);
    else if (isShownInRegion(policy.region, { registered: user.registered })) arranged.registered.push(policy);
    else if (isShownInRegion(policy.region, { living: user.living })) arranged.living.push(policy);
  }
  for (const group of [arranged.registered, arranged.living, arranged.national]) {
    group.sort(compareArranged);
  }
  return arranged;
}

function compareArranged(a: ArrangedPolicy, b: ArrangedPolicy): number {
  const isCityPolicy = ({ region }: ListedPolicy) => region.scope === "local" && region.sigungu !== null;
  return (
    Number(a.closed) - Number(b.closed) ||
    Number(isCityPolicy(b)) - Number(isCityPolicy(a)) ||
    b.updatedAt.localeCompare(a.updatedAt)
  );
}
