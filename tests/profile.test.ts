import { describe, expect, it } from "vitest";
import {
  createState, recordConditions, recordAnswer, markUnknown, toProfile, answerChoices, type AgentState,
} from "../src/lib/agent/profile";

const TODAY = "2026-12-17";
const start = (input: string): AgentState => createState("housing", input);

describe("recordConditions", () => {
  it("keeps a condition whose quote is in what the person wrote, ignoring spacing", () => {
    const state = start("세종에서 월세  살아요. 스물두 살이에요.");
    const { recorded, dropped } = recordConditions(state, [
      { key: "rentType", value: "monthly", quote: "월세 살아요" },
      { key: "livingRegion", value: "세종", quote: "세종에서" },
    ], TODAY);
    expect(dropped).toEqual([]);
    expect(recorded.map(({ key }) => key)).toEqual(["rentType", "livingRegion"]);
    expect(state.conditions["livingRegion"]).toEqual({ value: { sido: "세종특별자치시", sigungu: null }, quote: "세종에서", source: "input" });
  });

  it("drops a condition whose quote the person never wrote, and counts it", () => {
    const state = start("세종에서 월세 살아요.");
    const { dropped } = recordConditions(state, [{ key: "homeless.self", value: true, quote: "집이 없어요" }], TODAY);
    expect(dropped).toEqual([{ key: "homeless.self", reason: "quoteNotFound" }]);
    expect(state.conditions["homeless.self"]).toBeUndefined();
    expect(state.counts.droppedConditions).toBe(1);
  });

  it("drops values outside the allowed list and keys it does not know", () => {
    const state = start("기숙사에 살고 차가 있어요");
    const { dropped } = recordConditions(state, [
      { key: "rentType", value: "hostel", quote: "기숙사에 살고" },
      { key: "carColor", value: "red", quote: "차가 있어요" },
    ], TODAY);
    expect(dropped.map(({ reason }) => reason)).toEqual(["invalidValue", "unknownKey"]);
  });

  it("turns an age into a birth range and a stated place into an official name", () => {
    const state = start("스물두 살이고 주소는 천안이에요");
    recordConditions(state, [
      { key: "age", value: 22, quote: "스물두 살" },
      { key: "registeredRegion", value: "천안", quote: "주소는 천안" },
    ], TODAY);
    expect(state.conditions["birth"]?.value).toEqual({ earliest: "2003-12-18", latest: "2004-12-17" });
    expect(state.conditions["registeredRegion"]?.value).toEqual({ sido: "충청남도", sigungu: "천안시" });
  });

  it("drops a place that could be several places", () => {
    const state = start("광주시에 살아요");
    const { dropped } = recordConditions(state, [{ key: "livingRegion", value: "광주시", quote: "광주시에 살아요" }], TODAY);
    expect(dropped).toEqual([{ key: "livingRegion", reason: "invalidValue" }]);
  });

  it("records a sensitive group only when the person said it", () => {
    const state = start("저희집 차상위에요");
    recordConditions(state, [{ key: "sensitiveStatus", value: ["nearPoor"], quote: "차상위에요" }], TODAY);
    expect(toProfile(state).sensitiveStatus).toEqual({ nearPoor: true });
  });

  it("reads amounts as a range in won", () => {
    const state = start("연봉이 3천쯤이에요");
    recordConditions(state, [{ key: "personalIncome.self", value: { over: 28_000_000, upTo: 32_000_000 }, quote: "연봉이 3천쯤" }], TODAY);
    expect(toProfile(state)["personalIncome.self"]).toEqual({ over: 28_000_000, upTo: 32_000_000 });
  });
});

describe("answers chosen from chips", () => {
  it("records the chip without Claude, with the chip text as the quote", () => {
    const state = start("월세 지원 되나요?");
    recordAnswer(state, "rentType", "monthly", "월세");
    expect(state.conditions["rentType"]).toEqual({ value: "monthly", quote: "월세", source: "answer" });
  });

  it("remembers 'I don't know' so the question is not asked again", () => {
    const state = start("월세 지원 되나요?");
    markUnknown(state, "householdIncome.own");
    expect(state.unknown).toEqual(["householdIncome.own"]);
  });

  it("an exact birthday replaces the age range", () => {
    const state = start("스물두 살");
    recordConditions(state, [{ key: "age", value: 22, quote: "스물두 살" }], TODAY);
    recordAnswer(state, "birthDate", "2004-05-20", "2004-05-20");
    expect(toProfile(state).birth).toEqual({ earliest: "2004-05-20", latest: "2004-05-20" });
  });
});

describe("answerChoices", () => {
  it("gives labelled chips in Korean for a choice", () => {
    expect(answerChoices("rentType", [])).toContainEqual({ value: "monthly", label: "월세" });
  });

  it("labels amount ranges in 만 원", () => {
    const chips = answerChoices("personalIncome.self", [{ over: -1, upTo: 0 }, { over: 0, upTo: 70_000_000 }, { over: 70_000_000, upTo: null }]);
    expect(chips.map(({ label }) => label)).toEqual(["없음", "7,000만 원 이하", "7,000만 원 초과"]);
  });
});
