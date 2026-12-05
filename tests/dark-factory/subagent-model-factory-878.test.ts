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
 * Normalising that divergence would silently change two roles' model, which is a behaviour change smuggled into a
 * refactor. These assertions make that impossible to do by accident.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_MODEL_ID, SUBAGENT_MODEL_ENV } from "../../agent/model-config";
import { subagentModelId, SUBAGENT_ROLES } from "../../agent/subagent-model";

/** The reviewer roles' literal, which is deliberate and must survive the refactor. */
const REVIEWER_MODEL_ID = "~deepseek/deepseek-pro-latest";

describe("#878 the subagent model factory", () => {
  it("knows every subagent role - a factory that covers five of six is not a factory", () => {
    expect([...SUBAGENT_ROLES].sort()).toEqual([
      "orchestrator",
      "product-owner",
      "release-manager",
      "reviewer-code",
      "reviewer-security",
      "sprint-reporter",
    ]);
  });

  it("resolves four roles to the shared default", () => {
    for (const role of [
      "orchestrator",
      "product-owner",
      "release-manager",
      "sprint-reporter",
    ] as const) {
      expect(subagentModelId(role), `${role} must resolve the shared default`).toBe(
        DEFAULT_MODEL_ID,
      );
    }
  });

  it("resolves the two reviewers to their literal, not the shared default", () => {
    for (const role of ["reviewer-code", "reviewer-security"] as const) {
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
