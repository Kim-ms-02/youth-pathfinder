import { describe, expect, it } from "vitest";
import {
  createState, recordConditions, recordAnswer, markUnknown, toProfile, answerChoices, defaultQuestion, knownConditions, KEY_LABELS,
  type AgentState,
} from "../src/lib/agent/profile";
import { judgeCondition, type Condition } from "../src/lib/policy/eligibility";
import { buildResult, judgeAll, makeEnv } from "../src/lib/agent/tools";
import standards from "../data/income-standards.json";

const CONTEXT = { today: "2026-12-19", standards };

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

// Reported on 2026-12-19: the screen said "세대원 모두의 집 소유이(가) 맞지 않아요".
describe("reasons a policy does not fit read as sentences about the person's answers", () => {
  const reasons = (setup: (state: AgentState) => void, policyId: string) => {
    const state = createState("housing", "도와주세요");
    setup(state);
    return judgeAll(state, makeEnv({ date: "2026-12-19", time: "12:00" })).find(({ id }) => id === policyId)?.unmet ?? [];
  };

  it("says what the person answered for yes or no conditions", () => {
    // 버팀목전세자금대출 looks at every household member's home.
    const unmet = reasons((state) => recordAnswer(state, "homeless.household", false, "", TODAY), "161300000076");
    expect(unmet).toContain("세대원 중 집이 있는 사람이 있어요");
  });

  it("names the condition and the answer for chosen values, without particles that need guessing", () => {
    const unmet = reasons((state) => recordAnswer(state, "rentType", "jeonse", "", TODAY), "161300000099");
    expect(unmet).toContain("지금 사는 집의 계약 종류: 전세");
    expect(unmet.join(" ")).not.toMatch(/이\(가\)|을\(를\)|은\(는\)/);
  });

  it("explains an unmet condition that follows from another answer", () => {
    // Owning a home yourself means not every household member is homeless.
    const unmet = reasons((state) => recordAnswer(state, "homeless.self", false, "", TODAY), "161300000076");
    expect(unmet).toContain("본인 명의 집이 있어요");
  });
});

// Found on 2026-12-19 while checking the screens before deployment.
describe("result lists leave out what the person already answered", () => {
  const env = makeEnv({ date: "2026-12-19", time: "12:00" });

  it("does not ask to check a condition the person answered, even when another condition keeps it unknown", () => {
    // 청년월세 treats the person's home as unknown for married people, so an unknown marriage keeps it unknown.
    const state = createState("housing", "도와주세요");
    recordAnswer(state, "homeless.self", true, "", TODAY);
    const rent = judgeAll(state, env).find(({ id }) => id === "161300000099");
    expect(rent?.unknown).toContain("결혼 여부");
    expect(rent?.unknown).not.toContain("본인 집 소유");
  });

  it("drops a before-applying item the person already answered yes to", () => {
    const state = createState("job", "도와주세요");
    const itemsOf = (id: string) => buildResult(state, env, null).policies.find((policy) => policy.id === id)?.checkBeforeApply ?? [];
    expect(itemsOf("569000000391")).toContain("고용24에 구직등록을 했는지");
    recordAnswer(state, "jobSeekerRegistered", true, "", TODAY);
    expect(itemsOf("569000000391")).not.toContain("고용24에 구직등록을 했는지");
    expect(itemsOf("149200005007")).not.toContain("신청 전에 고용24에서 구직등록을 했는지");
  });
});

describe("known conditions read as what the person said", () => {
  it("shows a yes or no answer as the fact, without repeating the condition name", () => {
    const state = createState("housing", "도와주세요");
    recordAnswer(state, "homeless.self", true, "아니요, 본인 명의 집이 없어요", TODAY);
    recordAnswer(state, "rentType", "monthly", "월세", TODAY);
    expect(knownConditions(state).map(({ text }) => text)).toEqual(["본인 명의 집이 없어요", "지금 사는 집의 계약 종류: 월세"]);
  });
});

// The path a person takes: read the question shown, pick the chip that answers it, and the value stored.
// For each question: words it must contain, and what "예" and "아니요" mean for the stored value.
describe("yes or no questions: question text, chips and the stored value agree", () => {
  const cases: { key: string; asks: RegExp; yes: boolean; no: boolean }[] = [
    { key: "homeless.self", asks: /본인 명의.*집.*있나요/, yes: false, no: true },
    { key: "homeless.household", asks: /세대원.*집.*있나요/, yes: false, no: true },
    { key: "registeredAtResidence", asks: /전입신고/, yes: true, no: false },
    { key: "depositInsured", asks: /보증보험|반환보증/, yes: true, no: false },
    { key: "separateFromParents", asks: /부모님과 따로/, yes: true, no: false },
    { key: "householdHead", asks: /세대주/, yes: true, no: false },
    { key: "jobSeekerRegistered", asks: /구직 ?등록/, yes: true, no: false },
    { key: "sejongCompanyInterview", asks: /세종.*면접/, yes: true, no: false },
    { key: "largeCompanyRegularJob", asks: /대규모기업|대기업/, yes: true, no: false },
    { key: "businessRegistered", asks: /사업자등록/, yes: true, no: false },
  ];

  // The fallback once built "지금 받고 있는 지원을(를) 알려 주세요." from the condition name.
  it.each(Object.keys(KEY_LABELS))("asks %s in a natural sentence", (key) => {
    expect(defaultQuestion(key)).not.toMatch(/\((을|를|이|가|은|는|과|와|으)\)|을\(를\)|이\(가\)|은\(는\)/);
    expect(defaultQuestion(key)).toMatch(/[?.]$/);
  });

  it.each(cases)("$key", ({ key, asks, yes, no }) => {
    expect(defaultQuestion(key)).toMatch(asks);
    const chips = answerChoices(key, []);
    expect(chips).toHaveLength(2);
    for (const [word, stored] of [["예", yes], ["아니요", no]] as const) {
      const chip = chips.find(({ label }) => label.startsWith(word));
      expect(chip, `${key}: no chip starting with ${word}`).toBeDefined();
      const state = start("도와주세요");
      recordAnswer(state, key, chip?.value, chip?.label ?? "", TODAY);
      expect(toProfile(state)[key]).toBe(stored);
      // The chip says the fact itself, so it reads right whatever the question looks like.
      expect(chip?.label.length).toBeGreaterThan(word.length + 2);
    }
  });

  it("keeps the person's own home and the household's homes apart", () => {
    const state = start("도와주세요");
    const noHome = answerChoices("homeless.self", []).find(({ label }) => label.startsWith("아니요"));
    recordAnswer(state, "homeless.self", noHome?.value, noHome?.label ?? "", TODAY);
    expect(state.conditions["homeless.household"]).toBeUndefined();
    // Reported case: "no home of my own" must leave the household condition unknown, not unmet.
    const judge = (scope: string) => judgeCondition({ type: "homeless", scope } as Condition, toProfile(state), CONTEXT);
    expect(judge("self")).toBe("met");
    expect(judge("household")).toBe("unknown");
  });
});

// 주거안정 월세대출 and 버팀목 count "세대주 예정자" (head within a month of the loan) as household heads, so a plain
// "not the head" answer cannot rule them out: it stays to check, with the planned case named.
describe("household head, including people about to become one", () => {
  const env = makeEnv({ date: "2026-12-19", time: "12:00" });
  const PLANNED = "대출 실행 1개월 안에 세대주가 될 예정인지";
  const judged = (head: boolean) => {
    const state = createState("housing", "도와주세요");
    recordAnswer(state, "householdHead", head, head ? "예, 세대주예요" : "아니요, 세대주가 아니에요", TODAY);
    return judgeAll(state, env);
  };

  it("keeps both loans open, with the planned case to check, when the person is not the head yet", () => {
    for (const id of ["999000000025", "161300000076"]) {
      const policy = judged(false).find((candidate) => candidate.id === id);
      expect(policy?.status).not.toBe("notEligible");
      expect(policy?.unmet).toEqual([]);
      expect(policy?.unknown).toContain(PLANNED);
    }
  });

  it("does not ask about the planned case once the person is the head", () => {
    for (const id of ["999000000025", "161300000076"]) {
      expect(judged(true).find((candidate) => candidate.id === id)?.unknown).not.toContain(PLANNED);
    }
  });

  it("still rules out a plain household-head condition without the planned case", () => {
    const plain: Condition = { type: "householdHead", value: true };
    expect(judgeCondition(plain, { householdHead: false }, CONTEXT)).toBe("unmet");
    expect(judgeCondition({ ...plain, orPlanned: true }, { householdHead: false }, CONTEXT)).toBe("unknown");
    expect(judgeCondition({ ...plain, orPlanned: true }, { householdHead: true }, CONTEXT)).toBe("met");
  });
});

// A registered address in another 시·도 than the home means the person has not registered at the home.
describe("move-in registration read from the two places", () => {
  const env = makeEnv({ date: "2026-12-19", time: "12:00" });
  const MOVE_IN = "지금 사는 집으로 전입신고를 해야 신청할 수 있어요";
  const withPlaces = (registered: string, living: string) => {
    const state = createState("housing", "도와주세요");
    recordAnswer(state, "registeredRegion", { sido: registered, sigungu: null }, registered, TODAY);
    recordAnswer(state, "livingRegion", { sido: living, sigungu: null }, living, TODAY);
    return state;
  };

  it("counts as not registered at the home when the 시·도 differ", () => {
    expect(toProfile(withPlaces("충청남도", "세종특별자치시")).registeredAtResidence).toBe(false);
    expect(toProfile(withPlaces("세종특별자치시", "세종특별자치시")).registeredAtResidence).toBeUndefined();
  });

  it("keeps what the person answered", () => {
    const state = withPlaces("충청남도", "세종특별자치시");
    recordAnswer(state, "registeredAtResidence", true, "예, 전입신고를 했어요", TODAY);
    expect(toProfile(state).registeredAtResidence).toBe(true);
  });

  it("gives the youth monthly rent reason and leaves the move-in out of what to check", () => {
    const rent = judgeAll(withPlaces("충청남도", "세종특별자치시"), env).find(({ id }) => id === "161300000099");
    expect(rent?.unmet).toContain(MOVE_IN);
    expect(rent?.unknown ?? []).not.toContain(KEY_LABELS["registeredAtResidence"]);
  });
});

// The screen shows ages, not the birthday range the code keeps.
describe("age shown as 만 나이", () => {
  const env = makeEnv({ date: TODAY, time: "12:00" });
  const aged = (age: number) => {
    const state = createState("housing", "도와주세요");
    recordAnswer(state, "age", age, `만 ${age}세`, TODAY);
    return state;
  };

  it("shows the age in the known conditions and the copied text", () => {
    const [birth] = knownConditions(aged(23), TODAY);
    expect(birth?.value).toBe("만 23세");
    expect(birth?.text).toBe("나이: 만 23세");
  });

  it("shows an exact birthday as the age on that day", () => {
    const state = createState("housing", "도와주세요");
    recordAnswer(state, "birthDate", "2003-12-16", "2003-12-16", TODAY);
    expect(knownConditions(state, TODAY)[0]?.value).toBe("만 23세");
  });

  it("gives the age, not birthdays, as the reason a policy does not fit", () => {
    const rent = judgeAll(aged(41), env).find(({ id }) => id === "161300000099");
    expect(rent?.unmet).toContain("나이: 만 41세");
    expect((rent?.unmet ?? []).join()).not.toMatch(/출생|\d{4}-\d{2}-\d{2}/);
  });
});

// 기존주택 전세임대 has a notice open until 2026-12-31 that only takes single people.
describe("window while a notice is open", () => {
  const env = makeEnv({ date: "2026-12-19", time: "12:00" });
  const windowOf = (state: AgentState) => buildResult(state, env, null).policies.find(({ id }) => id === "999000000022")?.window;

  it("is open-but-to-check when the person is not ruled out yet", () => {
    expect(windowOf(createState("housing", "도와주세요"))).toBe("noticeOpen");
  });

  it("stays by notice when the notice rules the person out", () => {
    const state = createState("housing", "도와주세요");
    recordAnswer(state, "maritalStatus", "married", "결혼함", TODAY);
    expect(windowOf(state)).toBe("byNotice");
  });
});
