import { describe, expect, it } from "vitest";
import { judgeLink } from "../scripts/linkVerdict";

const PLUS = "https://plus.gov.kr/portal/benefitV2/benefitTotalSrvcList/benefitSrvcDtl";

describe("judgeLink", () => {
  it("counts a move that only adds a slash at the end of the same path and query as answered", () => {
    expect(judgeLink(`${PLUS}?svcSeq=1&svcId=2`, `${PLUS}/?svcSeq=1&svcId=2`, 200)).toBe("okSlash");
  });

  it("answers when nothing moved", () => {
    expect(judgeLink(`${PLUS}?svcSeq=1`, `${PLUS}?svcSeq=1`, 200)).toBe("ok");
  });

  it("still reports other moves", () => {
    expect(judgeLink("https://www.work24.go.kr", "https://www.work24.go.kr/cm/main.do", 200)).toBe("redirected");
    expect(judgeLink(`${PLUS}?svcSeq=1`, `${PLUS}/?svcSeq=9`, 200)).toBe("redirected");
    expect(judgeLink(`${PLUS}?svcSeq=1`, "https://plus.gov.kr/notice.html", 200)).toBe("redirected");
    expect(judgeLink(`${PLUS}?svcSeq=1`, `https://other.go.kr/portal/benefitV2/benefitTotalSrvcList/benefitSrvcDtl/?svcSeq=1`, 200)).toBe("redirected");
  });

  it("reports broken links whatever the address", () => {
    expect(judgeLink(`${PLUS}?svcSeq=1`, `${PLUS}/?svcSeq=1`, 404)).toBe("broken");
  });
});
