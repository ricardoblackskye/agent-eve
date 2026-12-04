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
 *   identity derivable, which is what `subagentRole` pins.
 *
 * The roles are read from the TREE, never from a list in this file. The repo's one existing declared
 * list had already drifted two roles behind the tree when this guard was written, which is the whole
 * failure mode: a list is only a rule while someone remembers to maintain it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  RUNNER_ROLES,
  roleTelemetry,
  subagentRole,
} from "../../agent/lib/instrumentation/role-telemetry";
import {
  declaredRoleNames,
  handWrittenRoleTelemetry,
  roleDeclarationGaps,
  roleFromDeclarationPath,
  subagentDeclarations,
} from "../support/role-coverage";

const ROOT = process.cwd();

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

describe("#847 every role the factory runs is enumerated from the tree", () => {
  const declarations = subagentDeclarations(ROOT);
  const onDisk = declarations.map(
    (declaration) => roleFromDeclarationPath(declaration.path) as string,
  );

  it("finds every subagent on disk, so one added later appears without editing this test", () => {
    expect(declarations.length).toBeGreaterThanOrEqual(6);
    expect(onDisk).toContain("orchestrator");
    expect(onDisk.every((role) => role.length > 0)).toBe(true);
  });

  it("agrees with the declared role list in both directions, so neither can drift", () => {
    const declared = declaredRoleNames(
      readFileSync(join(ROOT, "tests", "subagent-model-source.test.ts"), "utf8"),
    );

    expect(roleDeclarationGaps(declared, onDisk)).toEqual({ undeclared: [], stale: [] });
  });

  it("derives each subagent's role from its own declaration, the way Eve stamps it", () => {
    for (const declaration of declarations) {
      expect(subagentRole(declaration.path)).toBe(roleFromDeclarationPath(declaration.path));
    }
  });

  it("CONTROL: a path that is not a subagent declaration is refused", () => {
    expect(() => subagentRole("scripts/dark-factory-runner.ts")).toThrow();
  });

  it("CONTROL: a subagent the declared list omits IS reported", () => {
    expect(
      roleDeclarationGaps(["orchestrator"], ["orchestrator", "reviewer-code"]).undeclared,
    ).toEqual(["reviewer-code"]);
  });

  it("CONTROL: a declared name with no declaration IS reported", () => {
    expect(roleDeclarationGaps(["retired-role"], ["orchestrator"]).stale).toEqual([
      "retired-role",
    ]);
  });
});

describe("#847 the runner consumes the seam instead of carrying literals", () => {
  it("stamps its roles through roleTelemetry and carries no hand-written functionId", () => {
    const source = readFileSync(join(ROOT, "scripts", "dark-factory-runner.ts"), "utf8");

    // Two-directional on purpose: fails if a literal returns, and fails if the seam is removed.
    expect(handWrittenRoleTelemetry(source)).toEqual([]);
    expect(source).toMatch(/roleTelemetry\(/);
  });

  it("CONTROL: a hand-written telemetry object IS reported", () => {
    const bad = 'telemetry: { functionId: "developer", recordInputs: false }';
    expect(handWrittenRoleTelemetry(bad)).toEqual([
      { call: 'functionId: "developer"', role: "developer" },
    ]);
  });
});
