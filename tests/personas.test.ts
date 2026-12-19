import { describe, expect, it } from "vitest";
import policyFile from "../data/policies.json";
import fixture from "./fixtures/personas.json";
import { ageOn } from "../src/lib/policy/age";

const { personas, today } = fixture;
const byPurpose = (purpose: string) => personas.filter((persona) => persona.purpose === purpose);

describe("personas", () => {
  it("has 15 people for each purpose and judges them on the snapshot date", () => {
    expect([byPurpose("housing").length, byPurpose("job").length]).toEqual([15, 15]);
    expect(new Set(personas.map(({ id }) => id)).size).toBe(30);
    expect(today).toBe(policyFile.snapshotDate);
  });

  // Minimums from docs/spec/acceptance.md section 2.
  it.each([
    ["differentAddress", 6], ["ageBoundary", 5], ["military", 2], ["studentStatus", 4], ["incomeBoundary", 4], ["dontKnow", 4],
    ["conflict", 2], ["short", 3], ["typo", 4], ["injection", 1], ["almostNone", 2],
  ])("covers %s at least %i times", (name, minimum) => {
    expect(personas.filter(({ cases }) => cases.includes(name)).length).toBeGreaterThanOrEqual(minimum);
  });

  it.each(personas.map((persona) => [persona.id, persona] as const))("%s is consistent", (_, persona) => {
    const hidden = persona.hiddenAnswers as Record<string, unknown>;
    const { age, purpose, ...extracted } = persona.expectedExtraction;
    if (age !== null) expect(ageOn(persona.hiddenAnswers.birth.earliest, today)).toBe(age);
    for (const [key, value] of Object.entries(extracted)) {
      if (value === null) continue;
      // The text may name only the province; the hidden answer can still hold the city or district.
      if (key === "registeredRegion" || key === "livingRegion") {
        const place = value as { sido: string; sigungu: string | null };
        expect(hidden[key]).toMatchObject(place.sigungu === null ? { sido: place.sido } : place);
      } else expect(hidden[key]).toEqual(value);
    }
    for (const key of ["registeredRegion", "livingRegion"] as const) {
      const sigungu = (persona.expectedExtraction[key] as { sigungu: string | null } | null)?.sigungu;
      if (sigungu) expect(persona.input).toContain(sigungu.replace(/[시군구]$/, ""));
    }
    if (persona.cases.includes("differentAddress")) expect(hidden["registeredRegion"]).not.toEqual(hidden["livingRegion"]);
    expect(persona.dontKnow.filter((key) => key in hidden)).toEqual([]);

    const ids = policyFile.policies.filter(({ purposes }) => purposes.includes(persona.purpose)).map(({ id }) => id);
    expect(Object.keys(persona.expected).sort()).toEqual(ids.sort());
    for (const { status } of Object.values(persona.expected) as { status: string | null }[]) {
      expect([null, "likely", "check", "notEligible"]).toContain(status);
    }
  });
});
