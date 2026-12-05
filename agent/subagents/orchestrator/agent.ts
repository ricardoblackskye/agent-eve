import { defineAgent } from "eve";
import { subagentChatModel, subagentModelId } from "../../subagent-model";
import { buildGovernedDynamicModel } from "../../lib/dark-factory/governed-model";
import { createCostGate } from "../../lib/dark-factory/cost-gate";

const CONTEXT_WINDOW_TOKENS = 1_048_576;
const MODEL_ID = subagentModelId("orchestrator");


// Cost gate (#270): OPT-IN — `null` unless a budget backend is configured.
const gate = createCostGate({
  category: "orchestrator",
  env: process.env,
  model: MODEL_ID,
  inputTokens: CONTEXT_WINDOW_TOKENS,
});

const description =
  "Orchestrator: the chat and interaction front door. Takes a request, establishes what \"done\" " +
  "means, and answers it by routing work to the declared subagents (product-owner for stories; the " +
  "reviewer lenses for review). It does NOT drive a Dark Factory run - planning, coding, testing and " +
  "the pull request are the runner's job, not an agent's. Parks for a human decision rather than " +
  "guessing.";

// Two COMPLETE definitions: `defineAgent` requires an exact match against one of
// its model branches, and a dynamic model forbids `modelContextWindowTokens` as a
// sibling. A spread-built object would widen the union and match neither.
const definition =
  gate === null
    ? defineAgent({
        description,
        model: subagentChatModel("orchestrator"),
        modelContextWindowTokens: CONTEXT_WINDOW_TOKENS,
      })
    : defineAgent({
        description,
        model: buildGovernedDynamicModel({
          chatModel: subagentChatModel("orchestrator"),
          contextWindowTokens: CONTEXT_WINDOW_TOKENS,
          gate,
        }),
      });

export default definition;
