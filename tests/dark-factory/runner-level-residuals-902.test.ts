import { describe, expect, it } from "vitest";
import { assessPreservation } from "../../agent/lib/dark-factory/preservation-guard";
import { createValidationReport } from "../../agent/lib/dark-factory/tester-agent";

/**
 * #902 - the runner-level residuals the eval audit left behind.
 *
 * Two claims that were notes in issues and are now tests. Both are deterministic and drive no model, no sandbox
 * and no network.
 */

describe("#902 the preservation guard and a trailing newline", () => {
  const before = "line one\nline two\nline three\n";

  it("passes a newline-only edit, because the guard counts non-blank LINES", () => {
    // The DECISION, pinned rather than assumed: stripping the trailing newline removes no line, so it is not a
    // preservation failure. This matches the intermittent observation on the #816 pilot, and it means a future
    // tightening of the rule has to change this test deliberately rather than silently.
    const after = "line one\nline two\nline three"; // trailing newline stripped
    const verdict = assessPreservation({ path: "src/App.tsx", action: "modify", before, after });

    expect(verdict.ok).toBe(true);
    expect(verdict.removedLines).toBe(0);
    expect(verdict.beforeLines).toBe(3);
    expect(verdict.afterLines).toBe(3);
  });

  it("still refuses the rewrite the guard exists for, so the newline case is not the guard being asleep", () => {
    const verdict = assessPreservation({
      path: "src/App.tsx",
      action: "modify",
      before,
      after: "stub one\nstub two",
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.removedRatio).toBeGreaterThan(0.5);
  });
});

describe("#902 the Tester's evidence cannot hide a failed check", () => {
  const base = {
    timestamp: "2026-12-05T00:00:00.000Z",
    branch: "test/902",
    durationMs: 10,
  };

  it("reports overall failure when any single check failed", () => {
    const report = createValidationReport({
      ...base,
      staticAnalysis: { status: "pass" },
      smokeTests: { status: "fail", errors: ["2 of 10 assertions failed"] },
      securityScan: { status: "pass" },
    });

    expect(report.overall).toBe("fail");
    // The errors survive into the report: a failure that loses its reason is not evidence.
    expect(report.smokeTests).toEqual({ status: "fail", errors: ["2 of 10 assertions failed"] });
  });

  it("reports overall pass only when all three checks passed", () => {
    const report = createValidationReport({
      ...base,
      staticAnalysis: { status: "pass" },
      smokeTests: { status: "pass" },
      securityScan: { status: "pass" },
    });

    expect(report.overall).toBe("pass");
  });

  it("has no third state: a PassFail is pass or fail-with-errors, so an check that did not run cannot read as a pass", () => {
    const report = createValidationReport({
      ...base,
      staticAnalysis: { status: "fail", errors: ["check did not run"] },
      smokeTests: { status: "pass" },
      securityScan: { status: "pass" },
    });

    expect(report.overall).toBe("fail");
    expect(report.staticAnalysis).toEqual({ status: "fail", errors: ["check did not run"] });
  });
});
