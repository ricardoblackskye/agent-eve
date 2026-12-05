import { defineAgent } from "eve";
import { subagentChatModel, subagentModelId } from "../../subagent-model";
import { DEFAULT_MODEL_ID } from "../../model-config";
import { buildGovernedDynamicModel } from "../../lib/dark-factory/governed-model";
import { createCostGate } from "../../lib/dark-factory/cost-gate";

const CONTEXT_WINDOW_TOKENS = 1_048_576;
// The model this role runs on, by operator choice. Chosen for a review lens that has to reason about
// consequences rather than pattern-match a diff; it is a moving alias upstream, which is the operator's
// call and is why its price is set by `DF_MODEL_PRICE_*` rather than by a static table entry (ADR 0027).
const MODEL_ID = subagentModelId("reviewer-security");


// Cost gate (#270): OPT-IN - `null` unless a budget backend is configured.
//
// The category is an EXISTING one on purpose. `COST_CATEGORIES` is a deliberate vocabulary with a defaults map
// and a test that asserts the canonical set, so adding a member is a governance change - and #628 excludes
// governance from this work. This role therefore spends under the review category it belongs to, and budgeting
// the reviewer class distinctly is a decision for the wiring step rather than a side effect of adding a role.
const gate = createCostGate({
  category: "pr-review",
  env: process.env,
  model: MODEL_ID,
  inputTokens: CONTEXT_WINDOW_TOKENS,
});

const description =
  "Security Guard: reads the Developer's revision once through a security and robustness lens - credential " +
  "material, injection surfaces, authorization and tenancy boundaries, unsafe deserialization, TLS trust, " +
  "dependency cues, and the ways code leaks, grows without bound, races or blocks. It reports findings as " +
  "blocking or advisory with a named cause and owner, and it never edits the code it reads.";

// Two COMPLETE definitions: `defineAgent` requires an exact match against one of
// its model branches, and a dynamic model forbids `modelContextWindowTokens` as a
// sibling. A spread-built object would widen the union and match neither.
const definition =
  gate === null
    ? defineAgent({
        description,
        model: subagentChatModel("reviewer-security"),
        modelContextWindowTokens: CONTEXT_WINDOW_TOKENS,
      })
    : defineAgent({
        description,
        model: buildGovernedDynamicModel({
          chatModel: subagentChatModel("reviewer-security"),
          contextWindowTokens: CONTEXT_WINDOW_TOKENS,
          gate,
        }),
      });

export default definition;
