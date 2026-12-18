export type RentType = "jeonse" | "semiJeonse" | "monthly" | "dormitory" | "none";
export type JobStatus = "unemployed" | "under30Hours" | "over30Hours" | "selfEmployed";

// Only the facts the question rules need. The full condition state comes with profile.ts.
export type KnownConditions = { rentType?: RentType; jobStatus?: JobStatus };

export type QuestionCheck =
  | { allowed: true }
  | {
      allowed: false;
      reason:
        | "sensitive"
        | "rentTypeUnknown"
        | "noJeonseDeposit"
        | "jobStatusUnknown"
        | "notEmployee"
        | "notSelfEmployed";
    };

export type AskCheck = { allowed: true } | { allowed: false; reason: AskBlockReason };
export type AskBlockReason =
  | Exclude<QuestionCheck, { allowed: true }>["reason"]
  | "alreadyKnown"
  | "saidUnknown"
  | "doesNotSplit"
  | "forbidden"
  | "questionLimit";

export const LIMITS = { questions: 7, calls: 15 } as const;

export interface AskContext {
  known: KnownConditions;
  alreadyKnown: readonly string[];
  unknown: readonly string[];
  /** Conditions rank_questions says would change a remaining policy. */
  ranked: readonly string[];
  questionsAsked: number;
}

// Resident numbers, bank accounts, and exact amounts are never asked.
const MONEY = "(소득|연봉|월급|급여|수입|금액|재산|자산|매출)";
const FORBIDDEN = [
  /주민(등록)?\s*번호/, /계좌/, /통장\s*번호/,
  new RegExp(`${MONEY}.{0,15}(정확|몇\\s*원)|정확.{0,15}${MONEY}`),
];

const EMPLOYEE_ONLY = ["largeCompanyRegularJob"];
const SELF_EMPLOYED_ONLY = ["businessRegistered", "businessPeriod", "annualSales"];

export function checkQuestion(conditionType: string, known: KnownConditions): QuestionCheck {
  if (conditionType === "sensitiveStatus") return { allowed: false, reason: "sensitive" };
  if (conditionType === "depositInsured") {
    if (known.rentType === undefined) return { allowed: false, reason: "rentTypeUnknown" };
    if (known.rentType !== "jeonse" && known.rentType !== "semiJeonse") {
      return { allowed: false, reason: "noJeonseDeposit" };
    }
  }
  const isEmployeeOnly = EMPLOYEE_ONLY.includes(conditionType);
  if (isEmployeeOnly || SELF_EMPLOYED_ONLY.includes(conditionType)) {
    if (known.jobStatus === undefined) return { allowed: false, reason: "jobStatusUnknown" };
    if (isEmployeeOnly && known.jobStatus !== "over30Hours") return { allowed: false, reason: "notEmployee" };
    if (!isEmployeeOnly && known.jobStatus !== "selfEmployed") return { allowed: false, reason: "notSelfEmployed" };
  }
  return { allowed: true };
}

export function checkAsk(key: string, text: string, context: AskContext): AskCheck {
  if (context.questionsAsked >= LIMITS.questions) return { allowed: false, reason: "questionLimit" };
  if (FORBIDDEN.some((pattern) => pattern.test(text))) return { allowed: false, reason: "forbidden" };
  const rule = checkQuestion(key, context.known);
  if (!rule.allowed) return rule;
  if (context.alreadyKnown.includes(key)) return { allowed: false, reason: "alreadyKnown" };
  if (context.unknown.includes(key)) return { allowed: false, reason: "saidUnknown" };
  if (!context.ranked.includes(key)) return { allowed: false, reason: "doesNotSplit" };
  return { allowed: true };
}
