/**
 * #838 — an eval reports WHY its run failed, not only that it did.
 *
 * Eve's `EveEvalDerivedFacts` carries `failureCode`, which is the generic `MODEL_SELECTION_FAILED`. The reason
 * behind it - one of the governor's five - is in the failed step's message and never reaches the eval's output,
 * so a budget refusal is indistinguishable from a provider fault in the job summary a human reads.
 *
 * These tests fail until `evals/helpers/run-failure.ts` exists, and that is the point of writing them first.
 */

import { describe, expect, it } from "vitest";

import { describeRunFailure } from "../../evals/helpers/run-failure";

describe("#838 an eval reports why its run failed, not only that it did", () => {
  it("names the refusal reason the run's events carry", () => {
    // the shape a refused run produces: Eve's generic failure code, and a failed-step message that is the
    // governor's own operator-readable text
    const described = describeRunFailure({
      status: "failed",
      derived: { failureCode: "MODEL_SELECTION_FAILED" },
      events: [
        { type: "message.delta", delta: "" },
        {
          type: "turn.failed",
          message: "developer cost gate refused the call: budget_exceeded",
          details: { reason: "budget_exceeded", period: "2026-11" },
        },
      ],
    });

    expect(described.ok).toBe(false);
    expect(described.message).toContain("budget_exceeded");
    // and it still names the code Eve reported, so the two are not confused for one another
    expect(described.message).toContain("MODEL_SELECTION_FAILED");
  });

  it("passes a run that did not fail", () => {
    const described = describeRunFailure({
      status: "completed",
      derived: {},
      events: [],
    });
    expect(described.ok).toBe(true);
  });

  it("is fail-closed: a failure with no recoverable reason says so, rather than reporting nothing", () => {
    const described = describeRunFailure({
      status: "failed",
      derived: { failureCode: "MODEL_SELECTION_FAILED" },
      events: [{ type: "turn.failed", message: "" }],
    });

    expect(described.ok).toBe(false);
    // a clean-looking outcome for an unattributed failure is the bug #838 exists to remove
    expect(described.message).toContain("MODEL_SELECTION_FAILED");
    expect(described.message).toMatch(/reason/i);
    expect(described.message).toContain("cost gate refused");
  });

  it("does not pass a run that parked waiting for a human (#840)", () => {
    const described = describeRunFailure({
      status: "waiting",
      derived: {},
      events: [],
    });
    expect(described.ok).toBe(false);
  });

  it("names a park as a park rather than an unattributed failure (#840)", () => {
    const described = describeRunFailure({
      status: "waiting",
      derived: {},
      events: [],
    });
    expect(described.message).toMatch(/park|waiting/i);
  });

  it("does not report a failure it cannot judge (#840)", () => {
    // the eval handle may not carry a status at all; Eve's `succeeded()` is the gate, not this helper
    const described = describeRunFailure({ derived: {}, events: [] });
    expect(described.ok).toBe(true);
  });

  it("reads the failure from the events, which is the handle t actually exposes (#840)", () => {
    const described = describeRunFailure({
      events: [
        { type: "turn.failed", code: "MODEL_SELECTION_FAILED", message: "" },
      ],
    });
    expect(described.ok).toBe(false);
    expect(described.message).toContain("MODEL_SELECTION_FAILED");
  });
});
