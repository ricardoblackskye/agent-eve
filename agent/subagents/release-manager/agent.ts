import { defineAgent } from "eve";
import { subagentChatModel, subagentModelId } from "../../subagent-model";
import { DEFAULT_MODEL_ID } from "../../model-config";
import { buildGovernedDynamicModel } from "../../lib/dark-factory/governed-model";
import { createCostGate } from "../../lib/dark-factory/cost-gate";

const CONTEXT_WINDOW_TOKENS = 1_048_576;
// #270: use the priced default model so the cost gate can bound the call; the
// previous hardcoded `:free` id is not in the price table (would be `unpriced_model`).
const MODEL_ID = subagentModelId("release-manager");


// Cost gate (#270): OPT-IN — `null` unless a budget backend is configured.
const gate = createCostGate({
  category: "orchestrator",
  env: process.env,
  model: MODEL_ID,
  inputTokens: CONTEXT_WINDOW_TOKENS,
});

const description =
  "Release Manager: generates and maintains release notes from PR events, and creates architecture documentation. Called when a GitHub PR is created, updated, or merged.";

// Two COMPLETE definitions (see the product-owner note): a dynamic model forbids
// `modelContextWindowTokens` as a sibling, and a spread would widen the union.
const definition =
  gate === null
    ? defineAgent({
        description,
        model: subagentChatModel("release-manager"),
        modelContextWindowTokens: CONTEXT_WINDOW_TOKENS,
      })
    : defineAgent({
        description,
        model: buildGovernedDynamicModel({
          chatModel: subagentChatModel("release-manager"),
          contextWindowTokens: CONTEXT_WINDOW_TOKENS,
          gate,
        }),
      });

export default definition;
