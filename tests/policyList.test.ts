import { describe, expect, it } from "vitest";
import snapshot from "../data/policy-list.json";
import {
  arrangePolicyList,
  buildRegionIndex,
  findDeadlineEnd,
  isShownInRegion,
  isYouthPolicy,
  parseAgencyRegion,
  keepExtraPurposes,
  PURPOSE_FIELDS,
  PURPOSE_LABELS,
  resolvePlace,
  findPlaceInText,
  isListedAlready,
  youthCenterField,
  youthCenterPeriod,
  youthCenterRegion,
  type ListedPolicy,
  type UserRegions,
} from "../src/lib/policy/policyList";

const index = buildRegionIndex(
  ["충청남도", "대구광역시", "부산광역시", "경기도", "강원특별자치도", "경상남도", "전남광주통합특별시", "세종특별자치시", "서울특별시"],
  [
    "충청남도 천안시", "충청남도 공주시", "대구광역시 동구", "부산광역시 동구", "부산광역시 부산진구", "부산광역시 서구",
    "경기도 광주시", "경기도 성남시", "강원특별자치도 고성군", "경상남도 고성군", "강원특별자치도 태백시", "서울특별시 마포구",
  ],
);
const region = (name: string, type: string) => parseAgencyRegion(name, type, index);
const local = (sido: string, sigungu: string | null = null) => ({ scope: "local", sido, sigungu });

describe("parseAgencyRegion", () => {
  it("treats central agencies and public institutions as national", () => {
    expect(region("국토교통부", "중앙행정기관")).toEqual({ scope: "national" });
    expect(region("인천국제공항공사", "공공기관")).toEqual({ scope: "national" });
  });

  it.each([
    ["충청남도", "광역시도", local("충청남도")],
    ["충청남도 천안시", "시군구", local("충청남도", "천안시")],
    ["충청남도교육청", "교육청", local("충청남도")],
    ["재단법인세종특별자치시인재육성평생교육진흥원", "지방출자_출연기관", local("세종특별자치시")],
    ["강원특별자치도 태백시 상하수도사업소", "지방공기업", local("강원특별자치도", "태백시")],
    ["천안도시공사", "지방공기업", local("충청남도", "천안시")],
    ["마포복지재단", "지방출자_출연기관", local("서울특별시", "마포구")],
    ["(재)대구동구교육재단", "지방출자_출연기관", local("대구광역시", "동구")],
    ["재단법인부산진구장학회", "지방출자_출연기관", local("부산광역시", "부산진구")],
    ["부산서구장학회", "지방출자_출연기관", local("부산광역시", "서구")],
    ["부산도시공사", "지방공기업", local("부산광역시")],
    ["재단법인광주시문화재단", "지방출자_출연기관", local("경기도", "광주시")],
  ])("reads %s", (name, type, expected) => {
    expect(region(name, type)).toEqual(expected);
  });

  it("keeps a provincial hospital at province level even when a city is in its name", () => {
    expect(region("충청남도공주의료원", "지방출자_출연기관")).toEqual(local("충청남도"));
  });

  it.each(["재단법인고성교육재단", "광주교통공사", "재단법인세종문화회관", "(주)벡스코"])(
    "returns null instead of guessing for %s",
    (name) => {
      expect(region(name, "지방출자_출연기관")).toBeNull();
    },
  );
});

describe("isYouthPolicy", () => {
  const base = { userType: "개인", text: "주거비 지원", name: "주거비 지원", minAge: 0, maxAge: 120 };

  it("accepts a youth word or a youth age band", () => {
    expect(isYouthPolicy({ ...base, text: "대학생에게 지원" })).toBe(true);
    expect(isYouthPolicy({ ...base, minAge: 19, maxAge: 39 })).toBe(true);
  });

  it("rejects policies without either, such as the 18 to 44 childbirth band", () => {
    expect(isYouthPolicy(base)).toBe(false);
    expect(isYouthPolicy({ ...base, minAge: 18, maxAge: 44 })).toBe(false);
  });

  it("rejects organisations, ages outside 19 to 34, and change or stop requests", () => {
    expect(isYouthPolicy({ ...base, text: "청년", userType: "법인/시설/단체" })).toBe(false);
    expect(isYouthPolicy({ ...base, text: "청년", minAge: 35, maxAge: 49 })).toBe(false);
    expect(isYouthPolicy({ ...base, text: "청년", minAge: 13, maxAge: 18 })).toBe(false);
    expect(isYouthPolicy({ ...base, name: "청년월세 지원사업 변경신청", text: "청년" })).toBe(false);
  });
});

describe("isShownInRegion", () => {
  const user: UserRegions = {
    registered: { sido: "충청남도", sigungu: "천안시" },
    living: { sido: "세종특별자치시", sigungu: null },
  };
  const show = (sido: string, sigungu: string | null = null, regions = user) =>
    isShownInRegion({ scope: "local", sido, sigungu }, regions);

  it("shows national policies to everyone", () => {
    expect(isShownInRegion({ scope: "national" }, {})).toBe(true);
  });

  it("shows policies of the registered address and of the place the user lives", () => {
    expect(show("충청남도", "천안시")).toBe(true);
    expect(show("충청남도")).toBe(true);
    expect(show("세종특별자치시")).toBe(true);
  });

  it("hides other cities, other provinces, and same-named districts elsewhere", () => {
    expect(show("충청남도", "공주시")).toBe(false);
    expect(show("경기도")).toBe(false);
    expect(show("부산광역시", "동구", { living: { sido: "대구광역시", sigungu: "동구" } })).toBe(false);
  });

  it("shows only province-wide policies when the city is unknown", () => {
    const provinceOnly: UserRegions = { living: { sido: "충청남도", sigungu: null } };
    expect(show("충청남도", null, provinceOnly)).toBe(true);
    expect(show("충청남도", "천안시", provinceOnly)).toBe(false);
  });

  it("shows no local policy when the region is unknown", () => {
    expect(show("충청남도", null, {})).toBe(false);
  });
});

describe("PURPOSE_FIELDS", () => {
  it("puts each of the ten service fields under exactly one purpose", () => {
    const fields = Object.values(PURPOSE_FIELDS).flat();
    expect(fields).toHaveLength(10);
    expect(new Set(fields).size).toBe(10);
  });
});

describe("resolvePlace", () => {
  const regions = buildRegionIndex(
    Object.keys(snapshot.regions),
    Object.entries(snapshot.regions).flatMap(([sido, sigungus]) => sigungus.map((sigungu) => `${sido} ${sigungu}`)),
  );
  const merged = "전남광주통합특별시";

  it.each(["광주", "전남", "광주광역시", "전라남도", "전남광주", merged])("links %s to the merged city", (input) => {
    expect(resolvePlace(input, regions)).toEqual({ sido: merged, sigungu: null });
  });

  it.each([
    ["광주 북구", merged, "북구"],
    ["광주광역시 광산구", merged, "광산구"],
    ["전남 순천", merged, "순천시"],
    ["전라남도 순천시", merged, "순천시"],
    ["경기 광주", "경기도", "광주시"],
    ["경기도 광주시", "경기도", "광주시"],
    ["천안", "충청남도", "천안시"],
    ["천안시", "충청남도", "천안시"],
    ["세종시", "세종특별자치시", null],
    ["강원도 고성군", "강원특별자치도", "고성군"],
  ])("reads %s", (input, sido, sigungu) => {
    expect(resolvePlace(input, regions)).toEqual({ sido, sigungu });
  });

  it.each(["광주시", "동구", "고성", "고성군", "", "해외"])("returns null when %s is ambiguous or unknown", (input) => {
    expect(resolvePlace(input, regions)).toBeNull();
  });

  // Purposes without judged policies never call Claude, so the code reads the place from what was written.
  // Found on 2026-12-19: "세종에 사는…" with 문화 showed only national policies and missed 12 Sejong ones.
  it.each([
    ["세종에 사는 스물다섯 살이에요. 공연 볼 때 지원받고 싶어요.", "세종특별자치시", null],
    ["세종시에서 자취해요", "세종특별자치시", null],
    ["천안에서 일하고 있어요", "충청남도", "천안시"],
    ["전남 순천에 살아요", merged, "순천시"],
  ])("finds the place in %s", (text, sido, sigungu) => {
    expect(findPlaceInText(text, regions)).toEqual({ sido, sigungu });
  });

  it.each([
    "공연 할인 받고 싶어요",
    "주소는 공주인데 세종에 살아요",
    "고성에 살아요",
  ])("finds no place when there is none or more than one in %s", (text) => {
    expect(findPlaceInText(text, regions)).toBeNull();
  });

  it("shows policies of the merged city to a user who typed 광주 or 전남", () => {
    for (const input of ["광주", "전남"]) {
      const living = resolvePlace(input, regions) ?? undefined;
      const list = arrangePolicyList(snapshot.policies as ListedPolicy[], "job", { living }, "2026-12-17");
      expect(list.living.length).toBeGreaterThan(0);
      expect(list.living.every((policy) => policy.region.scope === "local" && policy.region.sido === merged)).toBe(true);
    }
  });
});

describe("arrangePolicyList", () => {
  const policy = (id: string, region: ListedPolicy["region"], updatedAt = "2026-01-01", field = "고용·창업", deadline = "상시신청"): ListedPolicy => ({
    id, region, updatedAt, field, deadline, name: id, summary: null, agency: "", url: "",
  });
  const at = (sido: string, sigungu: string | null = null) => ({ scope: "local" as const, sido, sigungu });
  const policies = [
    policy("national-old", { scope: "national" }, "2022-05-01"),
    policy("national-new", { scope: "national" }, "2026-11-01"),
    policy("chungnam", at("충청남도"), "2026-12-01"),
    policy("cheonan-old", at("충청남도", "천안시"), "2023-01-01"),
    policy("cheonan-new", at("충청남도", "천안시"), "2026-03-01"),
    policy("gongju", at("충청남도", "공주시")),
    policy("sejong", at("세종특별자치시")),
    policy("cheonan-housing", at("충청남도", "천안시"), "2026-03-01", "주거·자립"),
  ];
  const ids = (list: ListedPolicy[]) => list.map(({ id }) => id);
  const cheonan = { sido: "충청남도", sigungu: "천안시" };
  const TODAY = "2026-12-17";

  it("keeps only the chosen purpose, city before province, recently updated first", () => {
    const list = arrangePolicyList(policies, "job", {
      registered: cheonan,
      living: { sido: "세종특별자치시", sigungu: null },
    }, TODAY);
    expect(ids(list.registered)).toEqual(["cheonan-new", "cheonan-old", "chungnam"]);
    expect(ids(list.living)).toEqual(["sejong"]);
    expect(ids(list.national)).toEqual(["national-new", "national-old"]);
  });

  it("does not repeat a policy when both places share it", () => {
    const list = arrangePolicyList(policies, "job", { registered: cheonan, living: { sido: "충청남도", sigungu: "공주시" } }, TODAY);
    expect(ids(list.registered)).toEqual(["cheonan-new", "cheonan-old", "chungnam"]);
    expect(ids(list.living)).toEqual(["gongju"]);
  });

  it("shows only national policies when no region is known", () => {
    const list = arrangePolicyList(policies, "job", {}, TODAY);
    expect([list.registered, list.living]).toEqual([[], []]);
    expect(list.national).toHaveLength(2);
  });

  it("marks policies whose end date has passed as closed and moves them to the bottom of their group", () => {
    const ended = policy("cheonan-ended", at("충청남도", "천안시"), "2026-12-10", "고용·창업", "2026.02.02~2026.12.16");
    const openEnded = policy("cheonan-open", at("충청남도", "천안시"), "2026-12-09", "고용·창업", "2024. 5. ~ ");
    const list = arrangePolicyList([ended, openEnded, ...policies], "job", { registered: cheonan }, TODAY);
    expect(ids(list.registered)).toEqual(["cheonan-open", "cheonan-new", "cheonan-old", "chungnam", "cheonan-ended"]);
    expect(list.registered.filter(({ closed }) => closed).map(({ id }) => id)).toEqual(["cheonan-ended"]);
  });

  it("also shows a policy under its extra purposes, without removing it from its own", () => {
    const counselling = { ...policy("counselling", { scope: "national" }, "2026-01-01", "생활안정"), extraPurposes: ["취업"] };
    const plain = policy("plain", { scope: "national" }, "2026-01-01", "생활안정");
    const shown = (purpose: keyof typeof PURPOSE_FIELDS) =>
      ids(arrangePolicyList([counselling, plain], purpose, {}, TODAY).national);
    expect(shown("job")).toEqual(["counselling"]);
    expect(shown("financeLiving")).toEqual(["counselling", "plain"]);
    expect(shown("housing")).toEqual([]);
  });

  it("keeps a policy open on its last day", () => {
    const lastDay = policy("last-day", { scope: "national" }, "2026-01-01", "고용·창업", "2026.12.01~2026.12.17");
    expect(arrangePolicyList([lastDay], "job", {}, TODAY).national[0]?.closed).toBe(false);
    expect(arrangePolicyList([lastDay], "job", {}, "2026-12-18").national[0]?.closed).toBe(true);
  });
});

describe("findDeadlineEnd", () => {
  it.each([
    ["2026.02.02~2026.06.30", "2026-06-30"],
    ["2026-04-06 ~ 2026-04-17", "2026-04-17"],
    ["2025/1/10~2025/12/12(또는 예산 소진 시까지)", "2025-12-12"],
    ["20260201~20261215", "2026-12-15"],
    ["2026. 3. 18. ~ 4. 30. ", "2026-04-30"],
    ["2026년 3월 30일(월) 09:00 ~ 5월 29일(금) 16:00", "2026-05-29"],
    ["2026. 8. 10.(월) 09시~8.21.(금) 18시", "2026-08-21"],
    ["'26. 2. 9. ~ 12. 31.(예산소진시 마감)", "2026-12-31"],
    ["(2026년) 4. 20.~5.4.", "2026-05-04"],
    ["2026. 12. 31.까지", "2026-12-31"],
    ["2026. 3. 3. ~ 11. 30.(상시신청) ※ 예산 소진 시 마감", "2026-11-30"],
    ["'26. 8. 10.(월) ~ 11.30.(월) ※ 미사용 지원금은 회수 예정", "2026-11-30"],
    ["2023.09.06~2027.07.25", "2027-07-25"],
  ])("reads %s", (deadline, end) => {
    expect(findDeadlineEnd(deadline)).toBe(end);
  });

  it.each([
    ["2025. 3. ~ 2025. 12. ", "2025-12-31"],
    ["2024년 4월 ~ 6월", "2024-06-30"],
    ["2026.2월까지", "2026-02-28"],
  ])("uses the last day of the month when only the month is given: %s", (deadline, end) => {
    expect(findDeadlineEnd(deadline)).toBe(end);
  });

  it.each([
    ["(1차) '26. 2. 25.(수) ~ 6. 30.(화) / (2차) '26. 8. 10.(월) ~ 11.30.(월)", "2026-11-30"],
    ["상반기 : 2025. 11. 12. ~ 11. 26. 하반기 : 2026. 5. 18. ~ 6. 2.", "2026-06-02"],
    ["(26년 1분기) 3.3. ~ 4.1. (2분기) 6.1. ~ 6.30.", "2026-06-30"],
  ])("uses the latest end of several periods: %s", (deadline, end) => {
    expect(findDeadlineEnd(deadline)).toBe(end);
  });

  it.each([
    "2024. 5. ~ ",
    "2026. 4월~",
    "2025.01.20.(월)~지원 대상 인원 마감 시까지",
    "’26년 1월 ~ 예산 소진 시까지",
    "2023년 8월 예정",
    "2025년 1월중 모집공고",
    "상반기 : 2026-01-02~2026-02-13 / 하반기 : 미정",
    "2026.4.1.~.4.14. / 하반기 8월중 예정",
    "2026.01.15.~2025.12.15.",
    "2026.02.30~2026.02.31",
    "5.1.~5.31.",
    "매년 3월 ~ 4월",
    "상시신청",
    "퇴소 후 3년 이내",
    "문의 044-300-2025",
  ])("returns null when the end is not clear: %s", (deadline) => {
    expect(findDeadlineEnd(deadline)).toBeNull();
  });
});

describe("data/policy-list.json deadlines", () => {
  it("keeps the source deadline text for every policy", () => {
    expect((snapshot.policies as ListedPolicy[]).every((policy) => policy.deadline?.trim())).toBe(true);
  });
});

describe("keepExtraPurposes", () => {
  const listed = (id: string, name = id) =>
    ({ id, name, summary: null, agency: "", field: "생활안정", region: { scope: "national" }, url: "", deadline: "", updatedAt: "" }) as ListedPolicy;

  it("carries the hand-written purposes over to newly fetched policies", () => {
    const previous = [{ ...listed("a", "old name"), extraPurposes: ["취업"] }, listed("b")];
    expect(keepExtraPurposes(previous, [listed("a", "new name"), listed("b"), listed("c")])).toEqual([
      { ...listed("a", "new name"), extraPurposes: ["취업"] },
      listed("b"),
      listed("c"),
    ]);
  });

  it("stops instead of losing them when the policy is no longer in the list", () => {
    expect(() => keepExtraPurposes([{ ...listed("a"), extraPurposes: ["취업"] }], [listed("b")])).toThrow("a");
  });
});

describe("data/policy-list.json extra purposes", () => {
  const policies = snapshot.policies as ListedPolicy[];

  it("uses only the purpose names shown on screen", () => {
    const names: string[] = Object.values(PURPOSE_LABELS);
    expect(policies.flatMap(({ extraPurposes }) => extraPurposes ?? []).filter((name) => !names.includes(name))).toEqual([]);
  });

  it("shows 구직자 도약보장 패키지 under job", () => {
    const { national } = arrangePolicyList(policies, "job", {}, "2026-12-17");
    expect(national.map(({ id }) => id)).toContain("174100000088");
  });
});

describe("youth center policies: supplement for Sejong and national policies only", () => {
  const provinces = ["11", "26", "36", "41"];

  it("takes Sejong only when Sejong is the only area", () => {
    expect(youthCenterRegion({ zipCd: "36110", institutions: ["청년정책담당관"] }, provinces))
      .toEqual({ scope: "local", sido: "세종특별자치시", sigungu: null });
    expect(youthCenterRegion({ zipCd: "36110,11110", institutions: [] }, provinces)).toBeNull();
  });

  it("calls a policy national only when it covers every province and no institution is a local government", () => {
    const everywhere = "11110,26110,36110,41110";
    expect(youthCenterRegion({ zipCd: everywhere, institutions: ["한국콘텐츠진흥원"] }, provinces)).toEqual({ scope: "national" });
    expect(youthCenterRegion({ zipCd: everywhere, institutions: ["전남광주통합특별시 무안청사", "청년정책과"] }, provinces)).toBeNull();
    expect(youthCenterRegion({ zipCd: everywhere, institutions: ["경상북도 상주시 경제산업국"] }, provinces)).toBeNull();
    expect(youthCenterRegion({ zipCd: "11110,26110", institutions: ["고용노동부"] }, provinces)).toBeNull();
  });

  it("maps categories to the list's fields, and leaves out policy infrastructure and participation", () => {
    expect(youthCenterField("일자리", "취업")).toBe("고용·창업");
    expect(youthCenterField("일자리,교육", "취업,미래역량강화")).toBe("고용·창업");
    expect(youthCenterField("주거", "전월세 및 주거급여 지원")).toBe("주거·자립");
    expect(youthCenterField("교육･직업훈련", "교육비지원")).toBe("보육·교육");
    expect(youthCenterField("금융･복지･문화", "취약계층 및 금융지원")).toBe("생활안정");
    expect(youthCenterField("복지문화", "문화활동")).toBe("문화·환경");
    expect(youthCenterField("금융･복지･문화", "건강")).toBe("보건·의료");
    expect(youthCenterField("참여권리", "권익보호")).toBe("행정·안전");
    expect(youthCenterField("참여･기반", "정책인프라구축")).toBeNull();
    expect(youthCenterField("참여･기반", "청년참여")).toBeNull();
  });

  it("writes the application period so the list can tell when it ended", () => {
    expect(youthCenterPeriod("20260119 ~ 20260209")).toBe("2026.01.19 ~ 2026.02.09");
    expect(findDeadlineEnd(youthCenterPeriod("20260119 ~ 20260209"))).toBe("2026-02-09");
    expect(findDeadlineEnd(youthCenterPeriod(""))).toBeNull();
  });

  it("skips policies already listed in the same area, ignoring spaces, brackets and words like 안내", () => {
    const sejong = { scope: "local" as const, sido: "세종특별자치시", sigungu: null };
    const listed = [{ name: "세종시 청년 구직활동비 지원", region: sejong }, { name: "국민내일배움카드", region: { scope: "national" as const } }];
    expect(isListedAlready({ name: "세종시 청년구직활동비 지원(2026)", region: sejong }, listed)).toBe(true);
    expect(isListedAlready({ name: "국민내일배움카드 안내", region: { scope: "national" } }, listed)).toBe(true);
    expect(isListedAlready({ name: "국민내일배움카드", region: sejong }, listed)).toBe(false);
    expect(isListedAlready({ name: "청년 소상공인 지원 패키지", region: sejong }, listed)).toBe(false);
    // The region name in front says nothing new inside the same region.
    expect(isListedAlready({ name: "청년 구직활동비 지원", region: sejong }, listed)).toBe(true);
    expect(isListedAlready({ name: "세종특별자치시 청년 구직활동비 지원", region: sejong }, listed)).toBe(true);
    expect(isListedAlready({ name: "청년 구직활동비 지원 사업 운영", region: sejong }, listed)).toBe(true);
  });

  it("matches judged policies in any region, because they are shown above the list", () => {
    const judged = [{ name: "청년도전지원사업 안내", region: { scope: "national" as const } }];
    const sejong = { scope: "local" as const, sido: "세종특별자치시", sigungu: null };
    expect(isListedAlready({ name: "청년도전 지원사업 운영", region: sejong }, [], judged)).toBe(true);
    expect(isListedAlready({ name: "청년도전 지원사업 운영", region: sejong }, judged)).toBe(false);
    expect(isListedAlready({ name: "청년도전지원사업", region: { scope: "national" } }, [], judged)).toBe(true);
  });
});
