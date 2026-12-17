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
