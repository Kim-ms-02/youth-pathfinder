import type { Verdict } from "./eligibility.ts";

// Dates are "YYYY-MM-DD" in Korean time, so they can be compared as text.
// The birthday may be known only roughly, for example when someone gives just their age.
export interface BirthRange {
  earliest: string;
  latest: string;
}

export interface AgePerson {
  birth?: BirthRange;
  /** Time served, in months. 0 means no service. */
  militaryMonths?: number;
}

export interface AgeCondition {
  basis: { kind: "applicationDate" | "noticeDate" | "birthYear" | "birthDate"; date?: string };
  military: { kind: "subtract"; maxYears: number } | null;
  min?: number | null;
  max?: number | null;
  minBirthYear?: number;
  maxBirthYear?: number;
  minBirthDate?: string | null;
  maxBirthDate?: string | null;
}

const FIRST_DATE = "0000-01-01";
const LAST_DATE = "9999-12-31";

export function ageOn(birth: string, date: string): number {
  const years = Number(date.slice(0, 4)) - Number(birth.slice(0, 4));
  return date.slice(5) >= birth.slice(5) ? years : years - 1;
}

export function addMonths(date: string, months: number): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))).toISOString().slice(0, 10);
}

export function birthRangeFromAge(age: number, today: string): BirthRange {
  const dayAfter = new Date(`${addMonths(today, -12 * (age + 1))}T00:00:00Z`);
  dayAfter.setUTCDate(dayAfter.getUTCDate() + 1);
  return { earliest: dayAfter.toISOString().slice(0, 10), latest: addMonths(today, -12 * age) };
}

export function judgeAge(condition: AgeCondition, { birth, militaryMonths }: AgePerson, today: string): Verdict {
  if (!birth) return "unknown";
  if (condition.basis.kind === "noticeDate" && !condition.basis.date) {
    // The next notice may come any day within a year, so both ends of that year must agree.
    const [first, last] = [today, addMonths(today, 12)].map((date) =>
      judgeAge({ ...condition, basis: { kind: "noticeDate", date } }, { birth, militaryMonths }, today),
    );
    return first !== undefined && first === last ? first : "unknown";
  }
  if (!condition.military) return judgeWithService(condition, birth, 0, today);
  const limit = condition.military.maxYears * 12;
  if (militaryMonths !== undefined) return judgeWithService(condition, birth, Math.min(militaryMonths, limit), today);
  const without = judgeWithService(condition, birth, 0, today);
  return without === judgeWithService(condition, birth, limit, today) ? without : "unknown";
}

function judgeWithService(condition: AgeCondition, birth: BirthRange, months: number, today: string): Verdict {
  const { kind, date } = condition.basis;
  if (kind === "birthYear" || kind === "birthDate") {
    const from = condition.minBirthDate ?? (condition.minBirthYear ? `${condition.minBirthYear}-01-01` : FIRST_DATE);
    const to = condition.maxBirthDate ?? (condition.maxBirthYear ? `${condition.maxBirthYear}-12-31` : LAST_DATE);
    if (birth.latest < from || birth.earliest > to) return "unmet";
    return birth.earliest >= from && birth.latest <= to ? "met" : "unknown";
  }
  const reference = date ?? today;
  const isOldEnough = (born: string) => ageOn(born, reference) >= (condition.min ?? 0);
  // Service extends the upper age only.
  const isYoungEnough = (born: string) => ageOn(addMonths(born, months), reference) <= (condition.max ?? Infinity);
  if (!isOldEnough(birth.earliest) || !isYoungEnough(birth.latest)) return "unmet";
  return isOldEnough(birth.latest) && isYoungEnough(birth.earliest) ? "met" : "unknown";
}
