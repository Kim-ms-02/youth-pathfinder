import { createHmac, timingSafeEqual } from "node:crypto";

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

// Questions raised from 7 to 10 after the haiku rehearsal (2026-12-19). Ten questions need 12 calls, leaving 3.
export const LIMITS = { questions: 10, calls: 15 } as const;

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

// Sensitive statuses are recorded only when the person says them first, so no question may name one,
// whichever condition it claims to ask about.
// "수급" and "시설" alone would also stop "실업급여 수급" or "기숙사나 시설", so only their sensitive forms are listed.
const SENSITIVE_WORDS =
  /보호\s*종료|자립\s*준비|보육원|보호\s*시설|양육\s*시설|탈북|북한\s*이탈|장애|질병|수급자|기초\s*생활|차상위|한\s*부모/;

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

export interface RateLimits {
  conversationsPerHour: number;
  callsPerDay: number;
  /** Claude calls one address may make in an hour, across all its conversations. */
  callsPerHourPerAddress?: number;
}

const HOUR = 60 * 60 * 1000;
const KOREA_OFFSET = 9 * HOUR;
const koreanDay = (time: number) => new Date(time + KOREA_OFFSET).toISOString().slice(0, 10);

// Kept in memory, so each server instance counts on its own. The console spending limit is the final guard.
export function createRateLimiter(limits: RateLimits) {
  const starts = new Map<string, number[]>();
  // One entry per Claude call, by address.
  const addressCalls = new Map<string, number[]>();
  const recentCalls = (address: string, time: number) => (addressCalls.get(address) ?? []).filter((call) => time - call < HOUR);
  let day = "";
  let calls = 0;
  const resetDay = (time: number) => {
    if (koreanDay(time) !== day) {
      day = koreanDay(time);
      calls = 0;
    }
  };
  return {
    startConversation(address: string, time: number): boolean {
      const recent = (starts.get(address) ?? []).filter((start) => time - start < HOUR);
      if (recent.length >= limits.conversationsPerHour) {
        starts.set(address, recent);
        return false;
      }
      starts.set(address, [...recent, time]);
      return true;
    },
    canCall(time: number): boolean {
      resetDay(time);
      return calls < limits.callsPerDay;
    },
    canCallFrom(address: string, time: number): boolean {
      const recent = recentCalls(address, time);
      addressCalls.set(address, recent);
      return limits.callsPerHourPerAddress === undefined || recent.length < limits.callsPerHourPerAddress;
    },
    addCalls(count: number, time: number, address?: string) {
      resetDay(time);
      calls += count;
      if (address !== undefined && count > 0) {
        addressCalls.set(address, [...recentCalls(address, time), ...Array<number>(count).fill(time)]);
      }
    },
  };
}

export function checkAsk(key: string, text: string, context: AskContext): AskCheck {
  if (context.questionsAsked >= LIMITS.questions) return { allowed: false, reason: "questionLimit" };
  if (FORBIDDEN.some((pattern) => pattern.test(text))) return { allowed: false, reason: "forbidden" };
  if (SENSITIVE_WORDS.test(text)) return { allowed: false, reason: "sensitive" };
  const rule = checkQuestion(key, context.known);
  if (!rule.allowed) return rule;
  if (context.alreadyKnown.includes(key)) return { allowed: false, reason: "alreadyKnown" };
  if (context.unknown.includes(key)) return { allowed: false, reason: "saidUnknown" };
  if (!context.ranked.includes(key)) return { allowed: false, reason: "doesNotSplit" };
  return { allowed: true };
}

// The browser carries the conversation state between steps. The server signs each state it sends, so a state
// with lowered counts (calls, questions) is refused when it comes back. The JSON text is signed as sent.
const MIN_SECRET_LENGTH = 16;

export function signState(state: unknown, secret: string): string {
  if (secret.length < MIN_SECRET_LENGTH) throw new Error("State secret is missing or too short");
  return createHmac("sha256", secret).update(JSON.stringify(state)).digest("base64url");
}

export function verifyState(state: unknown, signature: unknown, secret: string): boolean {
  if (typeof signature !== "string") return false;
  const expected = Buffer.from(signState(state, secret));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
