import { readdirSync } from "node:fs";
import { join } from "node:path";

import { createOpenAI } from "@ai-sdk/openai";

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
 * The roles are ENUMERATED FROM THE TREE, not listed.
 *
 * A static list is how the previous guard came to name four subagents while the tree had six. Enumerating means a
 * subagent added later is covered without anyone editing this file, and #816's `reviewer-tester` - a seventh
 * directory on its own branch - needs no change here when it merges.
 */
const SUBAGENTS_DIR = join(import.meta.dirname, "subagents");

export const SUBAGENT_ROLES: readonly string[] = readdirSync(SUBAGENTS_DIR, {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const SUBAGENT_ROLE_SET: ReadonlySet<string> = new Set(SUBAGENT_ROLES);

/** True when the tree declares this role. Narrows, so a call site cannot pass a name with no directory. */
export function isSubagentRole(value: string): boolean {
  return SUBAGENT_ROLE_SET.has(value);
}

/**
 * Roles whose model is NOT the shared default.
 *
 * `reviewer-code` and `reviewer-security` resolved a literal before this refactor. That divergence is
 * preserved deliberately rather than normalised onto `DEFAULT_MODEL_ID`: normalising it would silently change
 * two roles' model, which is a behaviour change smuggled into a refactor. If the reviewers should share the
 * default, that is its own change with its own before/after evidence.
 */
const ROLE_MODEL_ID: Readonly<Record<string, string>> = {
  "reviewer-code": "~deepseek/deepseek-pro-latest",
  "reviewer-security": "~deepseek/deepseek-pro-latest",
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
  return process.env[SUBAGENT_MODEL_ENV] || ROLE_MODEL_ID[role] || DEFAULT_MODEL_ID;
}

/**
 * Built on FIRST USE, not at import (#373). The OpenRouter key comes from `.env`, which the runner loads in
 * `initEnv()` - at module scope, but after its own imports have been evaluated, because ESM hoists them.
 * Building this at module scope captured an EMPTY key, so every request went out unauthenticated while the
 * runner's log truthfully reported the key as present.
 *
 * `tests/dark-factory/model-key-lazy.test.ts` asserts this shape and must stay green: the deferral has to be
 * the provider CONSTRUCTION, not the key - passing a resolver as `apiKey` is rejected by tsc on this version
 * of `@ai-sdk/openai`, which types it as a string.
 */
let openrouterClient: ReturnType<typeof createOpenAI> | undefined;

function openrouter(): ReturnType<typeof createOpenAI> {
  openrouterClient ??= createOpenAI({
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: process.env.OPENROUTER_API_KEY ?? "",
    name: "openrouter",
  });
  return openrouterClient;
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
