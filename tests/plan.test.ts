import { describe, expect, it } from "vitest";
import { findCenters, findConflicts, groupByDocument, separateConflicts } from "../src/lib/plan/plan";

const policy = (id: string, documents: string[] = [], exclusive: string[] = []) => ({
  id, documents, exclusiveWith: exclusive.map((other) => ({ id: other, quote: `not with ${other}`, sourceUrl: "https://example.go.kr" })),
});
const rent = policy("rent", ["lease", "bankbook"], ["public"]);
const publicHousing = policy("public", ["id-card"], ["rent"]);
const account = policy("account", ["bankbook"]);

describe("findConflicts", () => {
  it("reports each pair once, with its source", () => {
    expect(findConflicts([rent, publicHousing, account])).toEqual([
      { ids: ["rent", "public"], quote: "not with public", sourceUrl: "https://example.go.kr" },
    ]);
  });

  it("finds a conflict written on one side only", () => {
    expect(findConflicts([account, policy("x", [], ["account"])]).map(({ ids }) => ids)).toEqual([["account", "x"]]);
  });

  it("ignores conflicts with policies that are not in the results", () => {
    expect(findConflicts([rent, account])).toEqual([]);
  });
});

describe("separateConflicts", () => {
  it("keeps the earlier policy and offers the other one as a choice instead", () => {
    expect(separateConflicts([rent, publicHousing, account])).toEqual({
      together: ["rent", "account"], alternatives: [{ id: "public", insteadOf: ["rent"] }],
    });
    expect(separateConflicts([publicHousing, rent]).together).toEqual(["public"]);
  });
});

describe("groupByDocument", () => {
  it("lists documents that more than one policy needs", () => {
    expect(groupByDocument([rent, publicHousing, account])).toEqual([{ documentId: "bankbook", policyIds: ["rent", "account"] }]);
  });
});

describe("findCenters", () => {
  const center = (id: string, sido: string, sigungu: string | null) => ({
    id, name: `${id} 청년센터`, address: "", phone: null, url: null, sido, sigungu,
  });
  const centers = [
    center("mapo", "서울특별시", "마포구"),
    center("seoul", "서울특별시", null),
    center("gangnam", "서울특별시", "강남구"),
    center("sejong", "세종특별자치시", null),
  ];
  const mapo = { sido: "서울특별시", sigungu: "마포구" };
  const nowon = { sido: "서울특별시", sigungu: "노원구" };
  const sejong = { sido: "세종특별자치시", sigungu: null };
  const jeju = { sido: "제주특별자치도", sigungu: "제주시" };
  const ids = (found: { centers: { id: string }[] }) => found.centers.map(({ id }) => id);

  it("uses the place someone lives, district first", () => {
    expect(ids(findCenters(centers, { living: mapo, registered: sejong }))).toEqual(["mapo"]);
    expect(findCenters(centers, { living: mapo }).match).toBe("sigungu");
  });

  it("falls back to the province when the district has no center", () => {
    expect(ids(findCenters(centers, { living: nowon }))).toEqual(["mapo", "seoul", "gangnam"]);
    expect(findCenters(centers, { living: nowon }).match).toBe("sido");
    expect(ids(findCenters(centers, { living: sejong }))).toEqual(["sejong"]);
  });

  // Found on 2026-12-19: a Sejong resident was told "your district has no center", but Sejong has no districts.
  it("does not call it a fallback when the place has no district", () => {
    expect(findCenters(centers, { living: sejong }).match).toBe("province");
    expect(findCenters(centers, { living: { sido: "서울특별시", sigungu: null } }).match).toBe("province");
  });

  it("uses the registered address only when the place someone lives is unknown", () => {
    expect(ids(findCenters(centers, { registered: sejong }))).toEqual(["sejong"]);
    expect(findCenters(centers, { registered: sejong }).basedOn).toBe("registered");
    expect(findCenters(centers, { living: mapo, registered: sejong }).basedOn).toBe("living");
  });

  it("finds nothing when no place is known or the province has no center", () => {
    expect(findCenters(centers, {})).toEqual({ centers: [], match: null, basedOn: null });
    expect(findCenters(centers, { living: jeju })).toEqual({ centers: [], match: null, basedOn: "living" });
  });
});
