/**
 * #847 - every role the factory runs is traceable, and a role added later cannot ship untraced.
 *
 * #855 guarded the SURFACES: it fails when a file declares its own tracing destination or disables
 * the declared one. Its own plan records what that deliberately leaves open - "This is not a
 * role-level span assertion" - and this file is that assertion, so a role can no longer be missing
 * from the trace while every surface guard stays green.
 *
 * Two halves, because the identity is carried by two different mechanisms:
 *
 * - the runner makes its own model calls, so it stamps the role itself (`roleTelemetry`);
 * - the subagents are driven by Eve's harness, which stamps `gen_ai.agent.name` from the agent's
 *   own definition and tells authors not to write a name field. There the repo's job is to keep the
 *   identity derivable and the model construction shared, not to invent a name.
 */
import { describe, expect, it } from "vitest";

import { RUNNER_ROLES, roleTelemetry } from "../../agent/lib/instrumentation/role-telemetry";

describe("#847 the runner's role identity is carried by one seam", () => {
  it("names the roles the runner drives itself", () => {
    expect([...RUNNER_ROLES].sort()).toEqual(["architect", "developer"]);
  });

  it("carries the role as the span identity, with content off", () => {
    for (const role of RUNNER_ROLES) {
      expect(roleTelemetry(role)).toEqual({
        functionId: role,
        recordInputs: false,
        recordOutputs: false,
      });
    }
  });

  it("CONTROL: a role the runner does not drive is refused rather than silently stamped", () => {
    expect(() => roleTelemetry("orchestrator")).toThrow();
  });
});
