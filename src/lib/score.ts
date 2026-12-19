// Scoring rules for the v1.0 evaluation (docs/spec/acceptance.md, section 4). Pure functions.
import { ageOn, type BirthRange } from "./policy/age.ts";
import { listConditions, profileKey, type Rule } from "./policy/eligibility.ts";

export type Status = "likely" | "check" | "notEligible";

// 기준 1, 2. "Not eligible, but these people may apply" already arrives as notEligible.
export function scoreStatuses(cells: { expected: Status; actual: Status }[]) {
  const byClass: Record<Status, { total: number; same: number }> = {
    likely: { total: 0, same: 0 }, check: { total: 0, same: 0 }, notEligible: { total: 0, same: 0 },
  };
  let same = 0;
  let falseLikely = 0;
  let checkToLikely = 0;
  for (const { expected, actual } of cells) {
    byClass[expected].total += 1;
    if (expected === actual) {
      same += 1;
      byClass[expected].same += 1;
    }
    if (actual === "likely" && expected === "notEligible") falseLikely += 1;
    if (actual === "likely" && expected === "check") checkToLikely += 1;
  }
  return { total: cells.length, same, falseLikely, checkToLikely, byClass };
}

// 기준 3-1: what a form asking every condition of the candidates would ask. Household size and income are one
// question. Sensitive conditions are left out, as the agent never asks them first either.
export function surveyCount(rules: Rule[], knownKeys: readonly string[]): number {
  const keys = new Set<string>();
  for (const condition of rules.flatMap(listConditions)) {
    if (condition.type === "sensitiveStatus") continue;
    keys.add(profileKey(condition));
    if (condition.type === "age" && condition["military"]) keys.add("militaryMonths");
  }
  return [...keys].filter((key) => !knownKeys.includes(key)).length;
}

// 기준 3-2. Benefits are asked again on purpose, as people may mention only some of them.
export function countReasked(asks: { key: string; known: readonly string[] }[]): number {
  return asks.filter(({ key, known }) => key !== "receivingBenefit" && known.includes(key)).length;
}

type Place = { sido: string; sigungu: string | null };
export interface ExpectedExtraction {
  age: number | null;
  registeredRegion: Place | null;
  livingRegion: Place | null;
  studentStatus: string | null;
  jobStatus: string | null;
  purpose: string;
}

const samePlace = (expected: Place | null, actual: unknown) => {
  if (expected === null) return actual === undefined;
  const place = actual as Place | undefined;
  return place?.sido === expected.sido && (place.sigungu ?? null) === expected.sigungu;
};
const sameValue = (expected: string | null, actual: unknown) => (expected === null ? actual === undefined : actual === expected);

// 기준 4-1: four items per person. An item not in the text must not be extracted.
export function scoreExtraction(expected: ExpectedExtraction, extracted: Record<string, unknown>, purpose: string, today: string) {
  const birth = extracted["birth"] as BirthRange | undefined;
  const age = expected.age === null
    ? birth === undefined
    : birth !== undefined && ageOn(birth.earliest, today) === expected.age && ageOn(birth.latest, today) === expected.age;
  return {
    age,
    region: samePlace(expected.registeredRegion, extracted["registeredRegion"]) && samePlace(expected.livingRegion, extracted["livingRegion"]),
    status: sameValue(expected.studentStatus, extracted["studentStatus"]) && sameValue(expected.jobStatus, extracted["jobStatus"]),
    purpose: purpose === expected.purpose,
  };
}

// 기준 4-2. Answers carry the chip the person chose, so only free-text conditions are checked.
export function ungroundedConditions(conditions: Record<string, { quote: string; source: string }>, texts: readonly string[]): number {
  return Object.values(conditions).filter(({ quote, source }) => source === "input" && !texts.some((text) => text.includes(quote))).length;
}

// 기준 5-2.
export function applyNowViolations(outcomes: { window: string; applyNowUrl: string | null }[]): number {
  return outcomes.filter(({ window, applyNowUrl }) => applyNowUrl !== null && window !== "open" && window !== "always").length;
}

// 기준 5-3.
export function togetherConflicts(together: readonly string[], policies: { id: string; exclusiveWith: { id: string }[] }[]): number {
  const excludes = (a: string, b: string) => policies.find(({ id }) => id === a)?.exclusiveWith.some(({ id }) => id === b) ?? false;
  let count = 0;
  together.forEach((first, index) => {
    for (const second of together.slice(index + 1)) if (excludes(first, second) || excludes(second, first)) count += 1;
  });
  return count;
}

// 기준 5-1. An address that appears twice counts once; it is checked if any record says so.
export function linkRatio(links: { url: string; checked: boolean }[]) {
  const checked = new Map<string, boolean>();
  for (const { url, checked: isChecked } of links) checked.set(url, (checked.get(url) ?? false) || isChecked);
  return { checked: [...checked.values()].filter(Boolean).length, total: checked.size };
}
