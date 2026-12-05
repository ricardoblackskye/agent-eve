import { defineAgent } from "eve";
import { subagentChatModel, subagentModelId } from "../../subagent-model";
import { DEFAULT_MODEL_ID } from "../../model-config";
import { buildGovernedDynamicModel } from "../../lib/dark-factory/governed-model";
import { createCostGate } from "../../lib/dark-factory/cost-gate";

const CONTEXT_WINDOW_TOKENS = 1_048_576;
// The model this role runs on, by operator choice, matching reviewer-security. It is a moving alias upstream,
// which is the operator's call and is why its price is set by `DF_MODEL_PRICE_*` rather than by a static table
// entry (ADR 0027) - see `.env.example`, where #815 documented the key.
const MODEL_ID = subagentModelId("reviewer-code");


// Cost gate (#270): OPT-IN - `null` unless a budget backend is configured.
//
// The category is an EXISTING one on purpose, for the reason #815 recorded: `COST_CATEGORIES` is a deliberate
// vocabulary with a defaults map and a test asserting the canonical set, so adding a member is a governance
// change and #628 excludes governance from this work. Reviewers spend under the review category.
const gate = createCostGate({
  category: "pr-review",
  env: process.env,
  model: MODEL_ID,
  inputTokens: CONTEXT_WINDOW_TOKENS,
});

const description =
  "Code Reviewer: reads the Developer's revision once for correctness against the plan, consistency with the " +
  "codebase's own patterns, maintainability, the user-facing states (loading, empty, error, success) and " +
  "design-system and accessibility consistency. It reports findings as blocking or advisory with a named cause " +
  "and owner, it never edits the code it reads, and it does NOT cover security - that lens is reviewer-security.";

// Two COMPLETE definitions: `defineAgent` requires an exact match against one of
// its model branches, and a dynamic model forbids `modelContextWindowTokens` as a
// sibling. A spread-built object would widen the union and match neither.
const definition =
  gate === null
    ? defineAgent({
        description,
        model: subagentChatModel("reviewer-code"),
        modelContextWindowTokens: CONTEXT_WINDOW_TOKENS,
      })
    : defineAgent({
        description,
        model: buildGovernedDynamicModel({
          chatModel: subagentChatModel("reviewer-code"),
          contextWindowTokens: CONTEXT_WINDOW_TOKENS,
          gate,
        }),
      });

export default definition;
