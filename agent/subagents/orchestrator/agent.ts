import { defineAgent } from "eve";
import { subagentChatModel, subagentModelId } from "../../subagent-model";
import { DEFAULT_MODEL_ID } from "../../model-config";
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
  "Orchestrator: the Dark Factory's entry point. Takes a GitHub issue, establishes what " +
  '"done" means, and drives it to a reviewed pull request by routing work to the Architect, ' +
  "Developer and Tester agents. Parks for a human decision rather than guessing, and opens a " +
  "pull request as the terminal automated action - it never merges.";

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
