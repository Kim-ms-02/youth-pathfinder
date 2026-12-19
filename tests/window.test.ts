import { describe, expect, it } from "vitest";
import { canApplyNow, judgeWindow, type PolicyWindow } from "../src/lib/policy/window";

const at = (date: string, time = "12:00") => ({ date, time });
const none = { lastPeriod: null, nextExpected: null };

describe("judgeWindow: fixed periods", () => {
  const window: PolicyWindow = { kind: "fixed", start: "2026-09-01", end: "2026-09-18", endTime: "18:00", ...none };

  it("is open from the first day until the closing time", () => {
    expect(judgeWindow(window, at("2026-08-31"))).toBe("upcoming");
    expect(judgeWindow(window, at("2026-09-01", "00:00"))).toBe("open");
    expect(judgeWindow(window, at("2026-09-18", "17:59"))).toBe("open");
    expect(judgeWindow(window, at("2026-09-18", "18:00"))).toBe("closed");
  });

  it("stays open all of the last day when no time is given", () => {
    expect(judgeWindow({ ...window, endTime: undefined }, at("2026-09-18", "23:59"))).toBe("open");
    expect(judgeWindow({ ...window, endTime: undefined }, at("2026-09-19", "00:00"))).toBe("closed");
  });

  it("waits for the opening time on the first day", () => {
    expect(judgeWindow({ ...window, startTime: "10:00" }, at("2026-09-01", "09:59"))).toBe("upcoming");
    expect(judgeWindow({ ...window, startTime: "10:00" }, at("2026-09-01", "10:00"))).toBe("open");
  });

  it("is closed when only a past period is known", () => {
    const past: PolicyWindow = { kind: "fixed", lastPeriod: { start: "2026-03-30", end: "2026-04-23" }, nextExpected: null };
    expect(judgeWindow(past, at("2026-12-18"))).toBe("closed");
  });
});

describe("judgeWindow: always and by notice", () => {
  const notice: PolicyWindow = {
    kind: "byNotice", ...none,
    currentNotice: { start: "2026-12-21", startTime: "10:00", end: "2026-12-23", endTime: "16:00" },
  };

  it("reports always-open policies", () => {
    expect(judgeWindow({ kind: "always", ...none }, at("2026-12-18"))).toBe("always");
  });

  it("is open during a notice only for people who meet both the policy and the notice", () => {
    expect(judgeWindow(notice, at("2026-12-22"), true)).toBe("open");
    expect(judgeWindow(notice, at("2026-12-22"), false)).toBe("byNotice");
    expect(judgeWindow(notice, at("2026-12-22"))).toBe("byNotice");
  });

  // The notice is open, but some of the person's conditions (policy or notice) are still unknown.
  it("says the notice is open when the person is not ruled out but not confirmed either", () => {
    expect(judgeWindow(notice, at("2026-12-22"), "unconfirmed")).toBe("noticeOpen");
    expect(judgeWindow(notice, at("2026-12-20"), "unconfirmed")).toBe("byNotice");
    expect(judgeWindow({ kind: "byNotice", ...none }, at("2026-12-22"), "unconfirmed")).toBe("byNotice");
  });

  it("stays by notice before, after, or without a notice", () => {
    expect(judgeWindow(notice, at("2026-12-21", "09:59"), true)).toBe("byNotice");
    expect(judgeWindow(notice, at("2026-12-23", "16:00"), true)).toBe("byNotice");
    expect(judgeWindow({ kind: "byNotice", ...none }, at("2026-12-22"), true)).toBe("byNotice");
  });
});

describe("canApplyNow", () => {
  it("allows the apply button only for open and always-open policies", () => {
    expect((["open", "always", "closed", "upcoming", "byNotice", "noticeOpen"] as const).filter(canApplyNow)).toEqual(["open", "always"]);
  });
});
