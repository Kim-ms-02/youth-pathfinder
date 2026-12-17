import { describe, expect, it } from "vitest";
import { findConflicts, groupByDocument, separateConflicts } from "../src/lib/plan/plan";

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
