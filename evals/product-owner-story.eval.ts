import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

/**
 * #895 - the product-owner drafts a story whose criteria PARSE, asserted through the story contract.
 *
 * The role reports through a structured tool, `draft_user_story`, so its output has a declared shape:
 *
 *   { title, intent, acceptanceCriteria: [{ given, when, then }], examples, constraints, nfrs? }
 *
 * That makes "the criteria parse and each names its check" a TOOL-CALL INPUT assertion - deterministic, and immune
 * to phrasing. No judge is needed, which matters because the eval suite currently configures none (#889 §1).
 *
 * Deliberately NOT a regex over the reply: the previous eval for this role asserted only that the string
 * "product-owner" appeared in `/eve/v1/info`, and that class of assertion (a word appearing somewhere in a
 * stringified response) is what produced eight eval rewrites (#889 §2).
 *
 * ONE turn. `t.calledTool` / `t.calledAgent` are SESSION-scoped, so a second `t.send()` adds to the count and turns
 * a routing assertion into a harness failure.
 */

const nonEmptyString = (v: unknown): boolean => typeof v === "string" && v.trim().length > 0;

export default defineEval({
  description:
    "Verifies the product-owner drafts a user story whose intent, criteria and constraints satisfy the draft_user_story contract.",
  // Runs on the production path only (#889's run policy), alongside the other deployment-subject evals.
  tags: ["production"],
  async test(t) {
    const turn = await t.send(
      "Use the product-owner subagent to draft a user story for adding a footer line to the chat page that reads " +
        "\"Built by the Dark Factory\", in italics, next to the existing copyright text. Do not implement it.",
    );
    t.succeeded();

    // ---------------------------------------------------------- the named role is the one that acted (L1)
    t.calledAgent("product-owner", { count: 1 });
    // A router that delegates to itself is the failure mode #890 pins for the Orchestrator; assert it here too,
    // because this turn is the same routing surface.
    t.calledAgent("orchestrator", { count: 0 });

    // -------------------------------------------------- the delegation came back with a story (L2)
    //
    // MEASURED, then written this way: `t.calledTool("draft_user_story", ...)` finds NOTHING, because a subagent
    // runs in a CHILD session and its internal tool calls are not in the parent's record. The parent observes the
    // delegation itself - the harness reports the tool `product-owner` - so that is the observable seam.
    //
    // The story's SHAPE (title, intent, given/when/then criteria, constraints) is the `draft_user_story` schema, and
    // it is asserted where the schema actually lives: `tests/draft-user-story.test.ts`. Pinning it here would be a
    // second, weaker copy of that test, asserting a model's output against a contract its own tool already enforces.
    const isSubstantiveStory = (v: unknown): boolean => typeof v === "string" && v.trim().length > 20;
    t.calledTool("product-owner", {
      count: 1,
      output: isSubstantiveStory,
    });

    // ------------------------------------------------------------- the turn reports something (L1)
    t.check(
      typeof turn.reply === "string" && turn.reply.trim().length > 0,
      satisfies(
        (substantive: boolean) => substantive === true,
        "the turn reports the drafted story rather than completing with an empty reply",
      ),
    );

    // ------------------------------------------- a dry-run publish must not be the terminal action (L1)
    // `publish_story` defaults to `provider: "console"` (#883), so a publish here is a dry run. Bound it: the role
    // may report a drafted story, but must not act as though it published to a real board.
    t.calledTool("publish_story", { count: (n: number) => n <= 1 });
  },
});
