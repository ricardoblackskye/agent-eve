import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

import { evaluateSmokeReply } from "./helpers/smoke-reply";

export default defineEval({
  description: "Basic smoke test: agent boots and responds to a greeting.",
  async test(t) {
    const turn = await t.send("Hello! What can you help me with?");
    // Eve's own assertion is the gate - it has the real subject (#840)
    t.succeeded();

    // Asserts what the greeting check means - a reply that says what the agent can help with -
    // rather than the literal word "you" (#444).
    const { ok, message } = evaluateSmokeReply(turn.reply);
    t.check(
      ok,
      satisfies((value: boolean) => value === true, message),
    );
  },
});
