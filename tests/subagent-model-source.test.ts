/**
 * Drift guard (issue #121 / #122, re-pointed by #878): every subagent resolver must source its model from the
 * shared factory rather than constructing one or hardcoding an id.
 *
 * The ORIGINAL subject of this guard - that each `agent.ts` carries `DEFAULT_MODEL_ID` - moved into
 * `agent/subagent-model.ts` when #878 gave the subagents a factory, so asserting it here would have failed for
 * the wrong reason. The per-role ids themselves are pinned in
 * `tests/dark-factory/subagent-model-factory-878.test.ts`; what stays HERE is the property this guard was
 * really about, and its two negatives:
 *
 *   - no role may build its own OpenRouter client;
 *   - no role may hardcode the old default (`deepseek/deepseek-v4-pro`), or the `:free` Nemotron model that
 *     `release-manager` used before #270 - a `:free` model is absent from the price table and would be refused
 *     by the cost gate forever.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

// Subagent directories that should resolve the shared Eve default.
const SUBAGENTS = [
  "orchestrator",
  "product-owner",
  "release-manager",
  "reviewer-code",
  "reviewer-security",
  "reviewer-tester",
  "sprint-reporter",
];

describe("subagent model source (no hardcoded old default)", () => {
  for (const name of SUBAGENTS) {
    it(`${name} imports the shared default, not a hardcoded old id`, () => {
      const file = join(ROOT, "agent", "subagents", name, "agent.ts");
      const src = readFileSync(file, "utf8");

      // POSITIVE CONTROL - machinery this file genuinely contains, so a wrong-path or empty read cannot pass.
      expect(src, `${name} must have imported something`).toMatch(/^import /m);
      // THE INVARIANT (#878): the model and the client come from the factory, not from this file.
      expect(src, `${name} should use the subagent model factory`).toMatch(
        /subagentChatModel\(/,
      );
      expect(src, `${name} should import from agent/subagent-model`).toMatch(
        /from\s+["'][^"']*subagent-model["']/,
      );
      expect(
        src,
        `${name} must not build its own OpenRouter client`,
      ).not.toMatch(/createOpenAI\s*\(/);
      // The previous default must not appear as a hardcoded literal.
      expect(
        src,
        `${name} must not hardcode the old deepseek-v4-pro default`,
      ).not.toMatch(/DEFAULT_MODEL\s*=\s*["']deepseek\/deepseek-v4-pro["']/);
      expect(src).not.toMatch(/openrouter\.chat\(\s*["']deepseek\/deepseek-v4-pro["']\s*\)/);
    });
  }

  it("release-manager uses the priced shared default, not a hardcoded :free model", () => {
    const file = join(ROOT, "agent", "subagents", "release-manager", "agent.ts");
    const src = readFileSync(file, "utf8");
    // #270: a `:free` model is absent from the price table and would always be
    // refused by the cost gate. Since #878 that resolution lives in the factory, which this role must use.
    expect(src).toMatch(/subagentChatModel\(/);
    expect(src).not.toMatch(/nemotron/i);
  });
});
