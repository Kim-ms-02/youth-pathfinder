import { describe, expect, it } from "vitest";
import { addMonths, ageOn, birthRangeFromAge, judgeAge, type AgeCondition } from "../src/lib/policy/age";

const TODAY = "2026-12-18";
const born = (earliest: string, latest = earliest) => ({ birth: { earliest, latest } });
const age = (min: number | null, max: number | null, maxYears?: number): AgeCondition => ({
  basis: { kind: "applicationDate" }, min, max, military: maxYears ? { kind: "subtract", maxYears } : null,
});

describe("ageOn", () => {
  it("goes up on the birthday", () => {
    expect(ageOn("2007-12-19", TODAY)).toBe(18);
    expect(ageOn("2007-12-18", TODAY)).toBe(19);
  });

  it("counts 1 March as the birthday of people born on 29 February in other years", () => {
    expect(ageOn("2004-02-29", "2026-02-28")).toBe(21);
    expect(ageOn("2004-02-29", "2026-03-01")).toBe(22);
  });
});

describe("addMonths", () => {
  it("keeps the day, or uses the last day of a shorter month", () => {
    expect(addMonths("1990-06-15", 18)).toBe("1991-12-15");
    expect(addMonths("2000-01-31", 1)).toBe("2000-02-29");
  });
});

describe("birthRangeFromAge", () => {
  it("covers every birthday that gives the age today", () => {
    const range = birthRangeFromAge(24, TODAY);
    expect(range).toEqual({ earliest: "2001-12-19", latest: "2002-12-18" });
    expect([ageOn(range.earliest, TODAY), ageOn(range.latest, TODAY)]).toEqual([24, 24]);
  });
});

describe("judgeAge", () => {
  it("includes the whole year of the upper age", () => {
    expect(judgeAge(age(19, 34), born("1991-12-19"), TODAY)).toBe("met");
    expect(judgeAge(age(19, 34), born("1991-12-18"), TODAY)).toBe("unmet");
    expect(judgeAge(age(19, 34), born("2007-12-19"), TODAY)).toBe("unmet");
  });

  it("is unknown without a birthday, or when the possible birthdays cross the limit", () => {
    expect(judgeAge(age(19, 34), {}, TODAY)).toBe("unknown");
    expect(judgeAge(age(19, 34), born("1991-01-01", "1991-12-31"), TODAY)).toBe("unknown");
    expect(judgeAge(age(19, 34), born("1990-01-01", "1990-12-31"), TODAY)).toBe("unmet");
  });

  it("accepts an open end", () => {
    expect(judgeAge(age(30, null), born("1950-01-01"), TODAY)).toBe("met");
    expect(judgeAge(age(null, 18), born("2010-01-01"), TODAY)).toBe("met");
  });

  it("uses the birth year or the birth dates when the notice does", () => {
    const byYear: AgeCondition = { basis: { kind: "birthYear" }, minBirthYear: 1991, maxBirthYear: 2007, military: null };
    expect(judgeAge(byYear, born("1991-01-01"), TODAY)).toBe("met");
    expect(judgeAge(byYear, born("1990-12-31"), TODAY)).toBe("unmet");
    const byDate: AgeCondition = { basis: { kind: "birthDate" }, minBirthDate: "1991-01-01", maxBirthDate: null, military: null };
    expect(judgeAge(byDate, born("2015-05-05"), TODAY)).toBe("met");
    expect(judgeAge(byDate, born("1990-06-01", "1991-05-31"), TODAY)).toBe("unknown");
  });

  it("uses the notice date when the data has one", () => {
    const condition: AgeCondition = { ...age(19, 39), basis: { kind: "noticeDate", date: "2026-12-10" } };
    expect(judgeAge(condition, born("2007-12-10"), TODAY)).toBe("met");
    expect(judgeAge(condition, born("2007-12-11"), TODAY)).toBe("unmet");
  });
});

describe("judgeAge: notice date not known yet", () => {
  const condition: AgeCondition = { ...age(19, 39), basis: { kind: "noticeDate" } };

  it("is unknown when a birthday within the next year decides it", () => {
    expect(judgeAge(condition, born("2007-12-19"), TODAY)).toBe("unknown");
    expect(judgeAge(condition, born("1987-12-18"), TODAY)).toBe("unknown");
    expect(judgeAge(condition, born("1987-01-05"), TODAY)).toBe("unknown");
  });

  it("is settled when the age fits, or does not, all through the year", () => {
    expect(judgeAge(condition, born("2007-12-18"), TODAY)).toBe("met");
    expect(judgeAge(condition, born("1987-12-19"), TODAY)).toBe("met");
    expect(judgeAge(condition, born("2008-12-19"), TODAY)).toBe("unmet");
    expect(judgeAge(condition, born("1986-12-18"), TODAY)).toBe("unmet");
  });
});

describe("judgeAge: military service", () => {
  // Aged 36 today.
  const aged36 = born("1990-06-01");

  it("subtracts the time served, as in the official example of two years up to 36", () => {
    expect(judgeAge(age(15, 34, 5), { ...aged36, militaryMonths: 24 }, TODAY)).toBe("met");
    expect(judgeAge(age(15, 34, 5), { ...born("1989-06-01"), militaryMonths: 24 }, TODAY)).toBe("unmet");
  });

  it("counts months, not whole years", () => {
    expect(judgeAge(age(19, 34, 6), { ...born("1990-07-01"), militaryMonths: 18 }, TODAY)).toBe("met");
    expect(judgeAge(age(19, 34, 6), { ...born("1990-06-01"), militaryMonths: 18 }, TODAY)).toBe("unmet");
  });

  it("stops at the upper limit of the policy", () => {
    const aged38 = { ...born("1988-06-01"), militaryMonths: 48 };
    expect(judgeAge(age(15, 34, 5), aged38, TODAY)).toBe("met");
    expect(judgeAge(age(15, 34, 3), aged38, TODAY)).toBe("unmet");
  });

  it("is unknown only when the unknown service could change the result", () => {
    expect(judgeAge(age(15, 34, 5), aged36, TODAY)).toBe("unknown");
    expect(judgeAge(age(15, 34, 5), born("2000-01-01"), TODAY)).toBe("met");
    expect(judgeAge(age(15, 34, 5), born("1980-01-01"), TODAY)).toBe("unmet");
  });

  it("never lowers the age below the minimum", () => {
    expect(judgeAge(age(19, 34, 5), { ...born("2007-01-01"), militaryMonths: 18 }, TODAY)).toBe("met");
  });

  it("is ignored when the policy has no military rule", () => {
    expect(judgeAge(age(19, 34), { ...aged36, militaryMonths: 24 }, TODAY)).toBe("unmet");
  });
});
