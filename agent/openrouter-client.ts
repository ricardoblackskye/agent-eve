import { createOpenAI } from "@ai-sdk/openai";

/**
 * The one OpenRouter client (#878).
 *
 * Extracted so the subagents' factory and the root chat agent's resolver share a single construction instead of
 * each carrying a copy - `chat-model.ts` held the seventh before this.
 *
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

export function openrouter(): ReturnType<typeof createOpenAI> {
  openrouterClient ??= createOpenAI({
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: process.env.OPENROUTER_API_KEY ?? "",
    name: "openrouter",
  });
  return openrouterClient;
}
