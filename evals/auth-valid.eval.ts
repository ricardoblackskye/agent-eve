import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

export default defineEval({
  description:
    "Agent responds when called with a valid bearer token (via EVE_EVAL_AUTH_TOKEN).",
  async test(t) {
    await t.send("Hello! What can you help me with?");
    // Eve's own assertion is the gate - it has the real subject (#840)
    t.succeeded();
  },
});
