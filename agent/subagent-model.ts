import { openrouter } from "./openrouter-client";
import { DEFAULT_MODEL_ID, SUBAGENT_MODEL_ENV } from "./model-config";

/**
 * The subagents' model source (#878).
 *
 * One place builds the OpenRouter client and one maps a role to its model id, because a change to the base URL,
 * the client name or the env resolution was previously a six-file edit with five chances to miss one - and a
 * missed one fails only at runtime, in one role, under conditions that look like a provider problem.
 *
 * This does NOT cover the root chat agent, which has its own resolver in `chat-model.ts` because it carries a
 * mock fallback and a resolved-pair contract that the subagents deliberately do not have. The runner and its
 * architect/developer agents reach the model through `chat-model.ts`, so nothing here changes their path.
 */

/**
 * The roles, LISTED - deliberately NOT read from disk here.
 *
 * A module-scope `readdirSync(import.meta.dirname, "subagents")` does not survive bundling, and the failure is
 * total: eve evaluates authored modules from `node_modules/.cache/eve/authored-modules/`, where no `subagents/`
 * directory exists, so the read throws ENOENT and EVERY authored module fails to evaluate. That broke the Vercel
 * build and the Eve Evals job together - `Failed to evaluate authored module: agent/subagents/orchestrator/agent.ts`.
 *
 * The tree is asserted in a TEST instead, which is where a filesystem read is safe: tests run in Node, unbundled.
 * `tests/dark-factory/subagent-model-factory-878.test.ts` enumerates `agent/subagents/*` and fails when this list
 * and the tree diverge, so adding a subagent (or #816's `reviewer-tester`) fails loudly rather than being
 * silently missed - the property the enumeration was for, obtained where it can actually be checked.
 */
export const SUBAGENT_ROLES: readonly string[] = [
  "orchestrator",
  "product-owner",
  "release-manager",
  "reviewer-code",
  "reviewer-security",
  "reviewer-tester",
  "sprint-reporter",
];

const SUBAGENT_ROLE_SET: ReadonlySet<string> = new Set(SUBAGENT_ROLES);

/** True when the tree declares this role. Narrows, so a call site cannot pass a name with no directory. */
export function isSubagentRole(value: string): boolean {
  return SUBAGENT_ROLE_SET.has(value);
}

/**
 * Roles whose model is NOT the shared default.
 *
 * `reviewer-code` and `reviewer-security` resolved a literal before this refactor. That divergence is
 * preserved deliberately rather than normalised onto `DEFAULT_MODEL_ID`: normalizing it would silently change
 * two roles' model, which is a behaviour change smuggled into a refactor. If the reviewers should share the
 * default, that is its own change with its own before/after evidence.
 */
export const ROLE_MODEL_OVERRIDES: Readonly<Record<string, string>> = {
  "reviewer-code": "~deepseek/deepseek-pro-latest",
  "reviewer-security": "~deepseek/deepseek-pro-latest",
  // #816's third review lens. Same literal as the other two reviewers, which is what it resolved before #878 -
  // without this entry it would silently fall through to DEFAULT_MODEL_ID.
  "reviewer-tester": "~deepseek/deepseek-pro-latest",
};

/**
 * The model id a role calls.
 *
 * Read at CALL time, not import time, for the same reason the client is (see below): the runner's `initEnv()`
 * runs after this module is evaluated.
 */
export function subagentModelId(role: string): string {
  if (!isSubagentRole(role)) {
    throw new Error(
      `Unknown subagent role "${role}". Known roles: ${SUBAGENT_ROLES.join(", ")}`,
    );
  }
  return process.env[SUBAGENT_MODEL_ENV] || ROLE_MODEL_OVERRIDES[role] || DEFAULT_MODEL_ID;
}

/**
 * The chat model for a role.
 *
 * No mock fallback, unlike `chat-model.ts`: the subagents always call OpenRouter today, and inheriting the root
 * agent's fallback would change six roles' behaviour in every environment without a key.
 */
export function subagentChatModel(role: string) {
  return openrouter().chat(subagentModelId(role));
}
