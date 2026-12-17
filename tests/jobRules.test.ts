import { describe, expect, it } from "vitest";
import policyFile from "../data/policies.json";
import { judgeAnswer, judgeRule, type Answers, type Rule } from "../src/lib/policy/eligibility";

const policyById = (id: string) => policyFile.policies.find((policy) => policy.id === id);

describe("Sejong interview suit rental", () => {
  const suit = policyById("569000000391");
  // Age has its own code later, so it is fixed as met here.
  const judge = (answers: Answers) =>
    judgeRule(suit?.rule as Rule, (condition) =>
      condition.type === "age"
        ? "met"
        : judgeAnswer(condition, {
            registeredRegion: "sejong", sejongCompanyInterview: false, jobStatus: "unemployed", ...answers,
          }),
    );

  it("does not need the job seeker registration to be judged", () => {
    expect(judge({ studentStatus: "graduated" })).toBe("met");
    expect(judge({ studentStatus: "graduated", jobSeekerRegistered: false })).toBe("met");
    expect(suit?.checkBeforeApply?.some(({ label }) => label.includes("구직등록"))).toBe(true);
  });

  it.each(["expectedGraduate", "graduated", "none"])("accepts %s", (studentStatus) => {
    expect(judge({ studentStatus })).toBe("met");
  });

  // The agency page has no graduation condition, but the government API does.
  it.each(["enrolled", "onLeave", "remoteUniversity"])("stays unknown for %s", (studentStatus) => {
    expect(judge({ studentStatus })).toBe("unknown");
  });

  it("is still ruled out by other conditions", () => {
    expect(judge({ studentStatus: "enrolled", jobStatus: "over30Hours" })).toBe("unmet");
  });
});
