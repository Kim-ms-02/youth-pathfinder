import { describe, expect, it } from "vitest";
import documentFile from "../data/documents.json";
import standards from "../data/income-standards.json";
import policyFile from "../data/policies.json";
import { isGroup, judgeCondition, judgePolicy, judgeRule, listConditions, type Policy } from "../src/lib/policy/eligibility";
import { judgeWindow, type PolicyWindow } from "../src/lib/policy/window";

const policies = policyFile.policies;
const ids = policies.map(({ id }) => id);

describe("data/policies.json", () => {
  it.each(policies.map((policy) => [policy.name, policy] as const))("%s is complete", (_, policy) => {
    const rules = [policy.rule, policy.window.currentNotice?.rule].filter(Boolean) as Policy["rule"][];
    for (const condition of [...rules.flatMap(listConditions), ...policy.checkBeforeApply, ...policy.exclusiveWith]) {
      expect(isGroup(condition as never)).toBe(false);
      expect(condition).toMatchObject({ quote: expect.stringMatching(/\S/), sourceUrl: expect.stringMatching(/^https:\/\//) });
    }
    const documentIds = documentFile.documents.map(({ id }) => id);
    expect(policy.documents.filter((id) => !documentIds.includes(id))).toEqual([]);
    for (const { id } of policy.exclusiveWith) {
      expect(ids).toContain(id);
      expect(policies.find((other) => other.id === id)?.exclusiveWith.map((back) => back.id)).toContain(policy.id);
    }
    expect(judgePolicy(policy as unknown as Policy, {}, { today: "2026-12-18", standards }).status).toBe("check");
  });

  it("uses the notice date of the open LH purchased rental notice for ages", () => {
    const housing = policies.find(({ id }) => id === "999000000021") as unknown as Policy;
    const ageOf = (birth: string) =>
      judgeRule(housing.rule, (condition) =>
        condition.type === "age" ? judgeCondition(condition, { birth: { earliest: birth, latest: birth } }, { today: "2026-12-18", standards })
          : condition.type === "studentStatus" || condition.type === "timeSinceGraduation" ? "unmet" : "met");
    // The notice itself says 1986.12.11. ~ 2007.12.10.
    expect(["1986-12-10", "1986-12-11", "2007-12-10", "2007-12-11"].map(ageOf)).toEqual(["unmet", "met", "met", "unmet"]);
  });

  it("tells a working student the challenge programme is only for the listed groups", () => {
    const challenge = policies.find(({ id }) => id === "149200005033") as unknown as Policy;
    const profile = {
      birth: { earliest: "2002-05-01", latest: "2002-05-01" }, registeredRegion: { sido: "서울특별시", sigungu: null },
      studentStatus: "enrolled", jobStatus: "over30Hours",
    };
    const result = judgePolicy(challenge, profile, { today: "2026-12-18", standards });
    expect(result.status).toBe("notEligible");
    expect(result.exceptFor?.map(({ type }) => type)).toEqual(["sensitiveStatus"]);
  });

  it("shows no apply button for the periods that have ended", () => {
    const statusOn = (date: string) =>
      Object.fromEntries(policies.map(({ id, window }) => [id, judgeWindow(window as unknown as PolicyWindow, { date, time: "12:00" }, true)]));
    const today = statusOn("2026-12-18");
    expect(ids.filter((id) => today[id] === "closed")).toEqual(["161300000099", "569000000390", "134200000046"]);
    expect(today["999000000021"]).toBe("byNotice");
    expect(statusOn("2026-12-22")["999000000021"]).toBe("open");
  });
});

// 버팀목 is one policy for two products: the general loan (any adult) and the youth loan (만 19~34세).
describe("버팀목 apply links", () => {
  const apply = policies.find(({ id }) => id === "161300000076")!.apply as { url: string; altLinks?: { label: string; url: string }[] };

  it("leads everyone to the general loan, and people aged 19 to 34 to the youth loan as well", () => {
    expect(apply.url).toBe("https://nhuf.molit.go.kr/FP/FP05/FP0502/FP05020101.jsp");
    expect(apply.altLinks).toEqual([
      expect.objectContaining({ label: "만 19~34세는 청년전용 버팀목", url: "https://nhuf.molit.go.kr/FP/FP05/FP0502/FP05020301.jsp" }),
    ]);
  });
});

// 2027년 동계 청년 행정인턴: 세종시 신청접수 page, 2026-12-21 09:00 ~ 2026-12-27 23:59 (checked 2026-12-19).
describe("세종시 청년 행정인턴, winter 2027", () => {
  const intern = policies.find(({ id }) => id === "569000000346")! as unknown as {
    window: PolicyWindow; apply: { url: string }; snapshotDate?: string;
  };
  const statusAt = (date: string, time: string) => judgeWindow(intern.window, { date, time }, true);

  it("takes applications from 2026-12-21 09:00 to 2026-12-27 23:59", () => {
    expect(statusAt("2026-12-19", "12:00")).toBe("upcoming");
    expect(statusAt("2026-12-21", "08:59")).toBe("upcoming");
    expect(statusAt("2026-12-21", "09:00")).toBe("open");
    expect(statusAt("2026-12-27", "23:59")).toBe("open");
    expect(statusAt("2026-12-28", "00:00")).toBe("closed");
  });

  it("links to the application list and shows its own data date", () => {
    expect(intern.apply.url).toBe("https://www.sejong.go.kr/prog/petition/citizen/sub04_0301/allList.do");
    expect(intern.snapshotDate).toBe("2026-12-19");
  });
});

// 합격 기준 5-1: an agency's front page is a failure. Apply, alternative and document links must lead to the page itself.
describe("apply and document links", () => {
  const frontPage = (url: string) => {
    const { pathname, search } = new URL(url);
    return search === "" && ["", "/", "/index.do", "/index.html", "/main.do", "/cm/main.do"].includes(pathname);
  };
  const links = [
    ...policies.flatMap(({ id, apply }) => {
      const { url, altLinks = [] } = apply as { url: string | null; altLinks?: { url: string }[] };
      return [url, ...altLinks.map((link) => link.url)].filter((link): link is string => Boolean(link)).map((link) => [id, link]);
    }),
    ...documentFile.documents.filter(({ url }) => url).map(({ id, url }) => [id, url as string]),
  ];

  it.each(links)("%s does not lead to a front page: %s", (_id, url) => {
    expect(frontPage(url)).toBe(false);
  });
});
