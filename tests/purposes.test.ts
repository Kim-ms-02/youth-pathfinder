import { describe, expect, it } from "vitest";
import { canStart, initialPurposeFrom, screenPurpose } from "../src/app/components/purposes.ts";

describe("initialPurposeFrom", () => {
  it("picks nothing when /find has no purpose", () => {
    expect(initialPurposeFrom(undefined)).toBeNull();
    expect(initialPurposeFrom("unknown")).toBeNull();
    expect(initialPurposeFrom(["job", "housing"])).toBeNull();
  });
  it("keeps the purpose from a home card link", () => {
    expect(initialPurposeFrom("job")).toBe("job");
    expect(initialPurposeFrom("housing")).toBe("housing");
  });
});

describe("canStart", () => {
  it("needs a purpose before starting", () => {
    expect(canStart({ busy: false, input: "세종 사는 대학생", purpose: null })).toBe(false);
    expect(canStart({ busy: false, input: "세종 사는 대학생", purpose: "job" })).toBe(true);
  });
  it("needs text and no request in flight", () => {
    expect(canStart({ busy: false, input: "   ", purpose: "job" })).toBe(false);
    expect(canStart({ busy: true, input: "세종 사는 대학생", purpose: "job" })).toBe(false);
  });
});

describe("screenPurpose", () => {
  it("uses the server state's purpose, not a later click on the screen", () => {
    expect(screenPurpose({ purpose: "housing" }, "housing")).toBe("housing");
    // The person sent housing; a click during the wait must not relabel the result.
    expect(screenPurpose({ purpose: "housing" }, "job")).toBe("housing");
  });
  it("falls back to the purpose sent with the request when there is no state (list only)", () => {
    expect(screenPurpose(null, "culture")).toBe("culture");
  });
});
