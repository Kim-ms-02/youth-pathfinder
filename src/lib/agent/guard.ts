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
