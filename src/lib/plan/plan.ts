export interface PlannedPolicy {
  id: string;
  documents: string[];
  exclusiveWith: { id: string; quote: string; sourceUrl: string }[];
}

export interface Conflict {
  ids: [string, string];
  quote: string;
  sourceUrl: string;
}

export function findConflicts(policies: PlannedPolicy[]): Conflict[] {
  return policies.flatMap((first, index) =>
    policies.slice(index + 1).flatMap((second) => {
      const reason =
        first.exclusiveWith.find(({ id }) => id === second.id) ?? second.exclusiveWith.find(({ id }) => id === first.id);
      return reason ? [{ ids: [first.id, second.id] as [string, string], quote: reason.quote, sourceUrl: reason.sourceUrl }] : [];
    }),
  );
}

// Takes policies in the preferred order. Later ones that conflict become a choice, never part of "apply to all".
export function separateConflicts(policies: PlannedPolicy[]) {
  const conflicts = findConflicts(policies);
  const together: string[] = [];
  const alternatives: { id: string; insteadOf: string[] }[] = [];
  for (const { id } of policies) {
    const insteadOf = together.filter((kept) => conflicts.some(({ ids }) => ids.includes(kept) && ids.includes(id)));
    if (insteadOf.length > 0) alternatives.push({ id, insteadOf });
    else together.push(id);
  }
  return { together, alternatives };
}

export function groupByDocument(policies: PlannedPolicy[]): { documentId: string; policyIds: string[] }[] {
  return [...new Set(policies.flatMap(({ documents }) => documents))]
    .map((documentId) => ({
      documentId,
      policyIds: policies.filter(({ documents }) => documents.includes(documentId)).map(({ id }) => id),
    }))
    .filter(({ policyIds }) => policyIds.length > 1)
    .sort((a, b) => b.policyIds.length - a.policyIds.length);
}

export interface YouthCenter {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  url: string | null;
  sido: string;
  sigungu: string | null;
}

interface CenterPlace {
  sido: string;
  sigungu: string | null;
}

export interface FoundCenters {
  centers: YouthCenter[];
  // sido: the district had no center, so the province's centers are shown. province: the place is only a province
  // (Sejong, or no district given), so its centers are the match itself.
  match: "sigungu" | "sido" | "province" | null;
  basedOn: "living" | "registered" | null;
}

// Centers to visit for policies that cannot be applied for online: where someone lives, else their registered address.
// Their own district first, then anywhere in the same province.
export function findCenters(
  centers: YouthCenter[],
  { living, registered }: { living?: CenterPlace | null; registered?: CenterPlace | null },
): FoundCenters {
  const place = living ?? registered;
  const basedOn = living ? "living" : registered ? "registered" : null;
  if (!place) return { centers: [], match: null, basedOn };
  const sameSido = centers.filter(({ sido }) => sido === place.sido);
  const sameSigungu = place.sigungu ? sameSido.filter(({ sigungu }) => sigungu === place.sigungu) : [];
  if (sameSigungu.length > 0) return { centers: sameSigungu, match: "sigungu", basedOn };
  if (sameSido.length > 0) return { centers: sameSido, match: place.sigungu ? "sido" : "province", basedOn };
  return { centers: [], match: null, basedOn };
}
