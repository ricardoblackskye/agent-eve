import { createOpenAI } from "@ai-sdk/openai";
import { defineAgent } from "eve";
import { buildGovernedDynamicModel } from "../../lib/dark-factory/governed-model";
import { createCostGate } from "../../lib/dark-factory/cost-gate";

const CONTEXT_WINDOW_TOKENS = 1_048_576;
// The model this role runs on, by operator choice, matching reviewer-code and reviewer-security. It is a
// moving alias upstream, which is the operator's call and is why its price is set by `DF_MODEL_PRICE_*`
// rather than by a static table entry (ADR 0027).
const MODEL_ID = process.env.MODEL_NAME || "~deepseek/deepseek-pro-latest";

/**
 * Built on FIRST USE, not at import (#373). The OpenRouter key comes from `.env`, which the runner loads in
 * `initEnv()` - at module scope, but after its own imports have been evaluated, because ESM hoists them.
 * Building this at module scope captured an EMPTY key, so every request went out unauthenticated while the
 * runner's log truthfully reported the key as present.
 */
let openrouterClient: ReturnType<typeof createOpenAI> | undefined;

function openrouter(): ReturnType<typeof createOpenAI> {
  openrouterClient ??= createOpenAI({
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: process.env.OPENROUTER_API_KEY,
    name: "openrouter",
  });
  return openrouterClient;
}

const chatModel = () => openrouter().chat(MODEL_ID);

// Cost gate (#270): OPT-IN - `null` unless a budget backend is configured. Reviewers spend under the
// existing `pr-review` category (#815) rather than adding a governance category (#628).
const gate = createCostGate({
  category: "pr-review",
  env: process.env,
  model: MODEL_ID,
  inputTokens: CONTEXT_WINDOW_TOKENS,
});

const description =
  "Tester: reads the Developer's revision once for its TESTS - whether the change carries tests that " +
  "exercise the behaviour it changes, whether those tests are comprehensive (edge cases, error paths, the " +
  "states a UI can be in, the cases the plan named), and whether the tests that exist actually passed (from " +
  "the run evidence the runner supplies). It reports findings as blocking or advisory with a named cause and " +
  "owner, it never edits the code it reads, and it holds only the testing lens - not correctness, UI/UX or " +
  "security.";

// Two COMPLETE definitions: `defineAgent` requires an exact match against one of
// its model branches, and a dynamic model forbids `modelContextWindowTokens` as a
// sibling. A spread-built object would widen the union and match neither.
const definition =
  gate === null
    ? defineAgent({
        description,
        model: chatModel(),
        modelContextWindowTokens: CONTEXT_WINDOW_TOKENS,
      })
    : defineAgent({
        description,
        model: buildGovernedDynamicModel({
          chatModel: chatModel(),
          contextWindowTokens: CONTEXT_WINDOW_TOKENS,
          gate,
        }),
      });

export default definition;
