import { describe, it, expect } from "vitest";
import { validateExecutionPlan, type ExecutionPlan } from "../../agent/lib/dark-factory/plan-validator";

// #857: a plan whose acceptanceCriteriaMap carries a non-string acId (the model
// returned `acId: 1`) used to throw `m.acId.toUpperCase is not a function` out of
// validateExecutionPlan, aborting the whole run. It must instead validate (coercing
// the id) so the run can proceed or fail cleanly rather than crashing.

describe("plan-validator: non-string acceptanceCriteria acId (#857)", () => {
  const storyNoAcs =
    "As a test for the Dark Factory I want to add a footer line to the home page " +
    "that says 'This is Built by the Dark Factory' in italics. No other changes.";

  const planWithNumericAcId = {
    storyId: 298,
    title: "Add Dark Factory footer line",
    summary: "Add a footer line to the home page",
    targetFiles: [
      { path: "src/App.jsx", action: "modify" as const, rationale: "Add footer" },
      { path: "src/App.test.jsx", action: "create" as const, rationale: "Test the footer" },
    ],
    acceptanceCriteriaMap: [
      {
        // deliberately a number, not a string (the model's shape)
        acId: 1 as unknown as string,
        description: "Footer shows the Dark Factory text in italics",
        testFile: "src/App.test.jsx",
        testCaseName: "renders the Dark Factory footer text",
      },
    ],
    dependencies: [],
  } as unknown as ExecutionPlan;

  it("does not throw on a numeric acId and returns a validation verdict", () => {
    const result = validateExecutionPlan(planWithNumericAcId, storyNoAcs);
    expect(typeof result.valid).toBe("boolean");
  });

  it("accepts the numeric-acId plan with no story ACs (the pilot's shape)", () => {
    const result = validateExecutionPlan(planWithNumericAcId, storyNoAcs);
    expect(result.valid).toBe(true);
  });

  it("still accepts the original string-acId shape", () => {
    const stringPlan = {
      ...planWithNumericAcId,
      acceptanceCriteriaMap: [
        {
          acId: "AC1",
          description: "Footer shows the Dark Factory text in italics",
          testFile: "src/App.test.jsx",
          testCaseName: "renders the Dark Factory footer text",
        },
      ],
    } as unknown as ExecutionPlan;
    const result = validateExecutionPlan(stringPlan, "**Acceptance Criteria**\n- AC1: footer renders");
    expect(result.valid).toBe(true);
  });
});
