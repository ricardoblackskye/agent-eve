/**
 * #878 - one factory for the subagents' OpenRouter client and chat model.
 *
 * RED first, and the assertion that matters is the per-role MODEL ID rather than the source's shape.
 *
 * Why: the failure a refactor of this kind introduces is runtime-only. A role whose id changes still type-checks and
 * still passes every test that does not assert the id - it then fails in one role, at the provider, under conditions
 * that read as an outage. So the id is pinned here per role, because the six roles do NOT agree today:
 *
 *   - four resolve `process.env.MODEL_NAME || DEFAULT_MODEL_ID`
 *   - reviewer-code and reviewer-security resolve `process.env.MODEL_NAME || "~deepseek/deepseek-pro-latest"`
 *
 * Normalizing that divergence would silently change two roles' model, which is a behaviour change smuggled into a
 * refactor. These assertions make that impossible to do by accident.
 */
import { describe, expect, it } from "vitest";

import { readdirSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_MODEL_ID, SUBAGENT_MODEL_ENV } from "../../agent/model-config";
import {
  isSubagentRole,
  ROLE_MODEL_OVERRIDES,
  subagentModelId,
  SUBAGENT_ROLES,
} from "../../agent/subagent-model";

/** The reviewer roles' literal, which is deliberate and must survive the refactor. */
const REVIEWER_MODEL_ID = "~deepseek/deepseek-pro-latest";

describe("#878 the subagent model factory", () => {
  it("matches the tree - a subagent added without listing it here FAILS rather than being missed", () => {
    // The module cannot read the tree (a module-scope read breaks the eve build - see agent/subagent-model.ts),
    // so the tree is asserted HERE, where a filesystem read is safe. That keeps the property the enumeration was
    // for: a role added to agent/subagents/ without being listed is a red test, not a silent omission.
    const onDisk = readdirSync(join(process.cwd(), "agent", "subagents"), {
      withFileTypes: true,
    })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();

    // Anti-vacuity first: an enumeration that finds nothing proves nothing.
    expect(onDisk.length).toBeGreaterThan(0);
    expect([...SUBAGENT_ROLES].sort(), "SUBAGENT_ROLES and agent/subagents/* have diverged").toEqual(onDisk);
    for (const role of onDisk) expect(isSubagentRole(role)).toBe(true);
    expect(isSubagentRole("not-a-role")).toBe(false);
  });

  it("resolves each overridden role to its own id, and EVERY other role to the shared default", () => {
    // Driven by the override map and the enumeration, NOT by a hardcoded pair: an earlier version of this test
    // skipped `reviewer-code`/`reviewer-security` by name, so #816's third reviewer - which has an override -
    // failed here. The data says which roles are exceptional; the test reads the data.
    for (const [role, id] of Object.entries(ROLE_MODEL_OVERRIDES)) {
      expect(subagentModelId(role), `${role} must keep its own id`).toBe(id);
    }
    for (const role of SUBAGENT_ROLES) {
      if (role in ROLE_MODEL_OVERRIDES) continue;
      expect(subagentModelId(role), `${role} must resolve the shared default`).toBe(
        DEFAULT_MODEL_ID,
      );
    }
  });

  it("refuses a role with no directory, rather than silently using the default", () => {
    expect(() => subagentModelId("reviewer-tester-but-not-really")).toThrow(
      /Unknown subagent role/,
    );
  });

  it("resolves the reviewers to their literal, not the shared default", () => {
    // The literal itself is pinned here; WHICH roles carry it is the override map's business (above).
    for (const role of ["reviewer-code", "reviewer-security", "reviewer-tester"]) {
      expect(subagentModelId(role), `${role} must keep its own id`).toBe(
        REVIEWER_MODEL_ID,
      );
    }
  });

  it(`reads the subagent env name, not the chat one`, () => {
    // SUBAGENT_MODEL_ENV already exists in model-config, so the split is deliberate, not an accident.
    expect(SUBAGENT_MODEL_ENV).toBe("MODEL_NAME");
  });

  it("lets the env override win for every role", () => {
    const previous = process.env[SUBAGENT_MODEL_ENV];
    process.env[SUBAGENT_MODEL_ENV] = "some/override-model";
    try {
      for (const role of SUBAGENT_ROLES) {
        expect(subagentModelId(role), `${role} must honour the env override`).toBe(
          "some/override-model",
        );
      }
    } finally {
      if (previous === undefined) delete process.env[SUBAGENT_MODEL_ENV];
      else process.env[SUBAGENT_MODEL_ENV] = previous;
    }
  });
});
