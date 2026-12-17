export type RentType = "jeonse" | "semiJeonse" | "monthly" | "dormitory" | "none";

// Only the facts the question rules need. The full condition state comes with profile.ts.
export type KnownConditions = { rentType?: RentType };

export type QuestionCheck =
  | { allowed: true }
  | { allowed: false; reason: "sensitive" | "rentTypeUnknown" | "noJeonseDeposit" };

export function checkQuestion(conditionType: string, known: KnownConditions): QuestionCheck {
  if (conditionType === "sensitiveStatus") return { allowed: false, reason: "sensitive" };
  if (conditionType === "depositInsured") {
    if (known.rentType === undefined) return { allowed: false, reason: "rentTypeUnknown" };
    if (known.rentType !== "jeonse" && known.rentType !== "semiJeonse") {
      return { allowed: false, reason: "noJeonseDeposit" };
    }
  }
  return { allowed: true };
}
