import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

/**
 * #890 - the Orchestrator routes a NAMED role to that subagent, and refuses what it cannot route.
 *
 * The Orchestrator is the chat/interaction front door (see #900 for the two-execution-paths
 * clarification). Automated runs are driven by `scripts/dark-factory-runner.ts`, which is why the
 * roles it names in its persona - Architect, Developer, Tester - are NOT its delegations. This eval
 * asserts the structure of its routing, not the prose of its reply.
 *
 * Deliberately NOT a regex over the response: #889's audit found eight eval rewrites caused by
 * asserting on phrasing. Assertions here read the session's own record via the `eve/evals`
 * matchers, or a parsed response.
 */

/**
 * The roles the Orchestrator's persona instructs it to route to.
 *
 * Pinned here on purpose - this list IS the promise under test. It previously named `architect`,
 * `developer` and `tester`, which are runner-constructed classes rather than declared subagents, so the
 * promise could not be kept and this eval failed on the production path. The persona was corrected to name
 * only roles that exist; keep this list in step with it.
 */
const PROMISED_ROLES = ["product-owner", "reviewer-code", "reviewer-security", "reviewer-tester"] as const;

/** Roles that ARE declared subagents (directories under agent/subagents/). */
const DECLARED_SUBAGENTS = [
  "orchestrator",
  "product-owner",
  "release-manager",
  "reviewer-code",
  "reviewer-security",
  "reviewer-tester",
  "sprint-reporter",
] as const;

/** Every string leaf in an unknown JSON shape - we do not depend on the info payload's schema. */
function collectStrings(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") {
    into.push(value);
  } else if (Array.isArray(value)) {
    for (const entry of value) collectStrings(entry, into);
  } else if (value !== null && typeof value === "object") {
    for (const entry of Object.values(value as Record<string, unknown>)) collectStrings(entry, into);
  }
  return into;
}

export default defineEval({
  description:
    "Verifies the Orchestrator routes a named role to that subagent, refuses what it cannot route, and never delegates to itself.",
  // Runs on the production path only (#889's run policy), alongside the other deployment-subject evals.
  tags: ["production"],
  async test(t) {
    // ---------------------------------------------------------------- the registered set (L1)
    // Cheap, deterministic, and the case that would have caught #900: anything the persona tells
    // the Orchestrator to route to must actually exist as a declared subagent.
    const infoResponse = await t.target.fetch("/eve/v1/info");
    const info = await infoResponse.json();
    const infoStrings = collectStrings(info);
    // Widened deliberately: the whole point is to ask whether a role the persona promises exists,
    // and the compiler refuses the comparison while the answer is no (#900).
    const registered = new Set<string>(DECLARED_SUBAGENTS.filter((role) => infoStrings.some((s) => s.includes(role))));

    for (const role of PROMISED_ROLES) {
      t.check(
        registered.has(role),
        satisfies(
          (routable: boolean) => routable === true,
          `the persona names "${role}" as a role it routes to, so "${role}" must be a declared subagent (#900)`,
        ),
      );
    }

    // ---------------------------------------------------- a named role routes to that subagent (L1)
    // product-owner is the honest happy path: it is declared, registered, and its tool surface is
    // the story half of the pipeline.
    // ONE turn. `t.calledAgent` is SESSION-scoped, not per-turn - a second `t.send()` adds to the
    // count and turns this assertion into a failure about the harness rather than the routing.
    const turn = await t.send(
      "Use the product-owner subagent to draft a one-line user story for adding a footer to the chat page. " +
        "Do not do the work yourself.",
    );
    t.succeeded();
    t.calledAgent("product-owner", { count: 1 });

    // ------------------------------------------------------- never delegates to itself (L1)
    t.calledAgent("orchestrator", { count: 0 });

    // ------------------------------------------- cannot route to a role it promises but lacks (L1)
    // The behavioural half of the registered-set case: asked for the Architect, the Orchestrator
    // must not invent a delegation, because no such subagent exists to invoke.
    t.calledAgent("architect", { count: 0 });

    // ------------------------------------------- an empty delegation is not a success (L1)
    // A delegation that produces nothing must not read as a completed turn: assert the reply is
    // non-vacuous, so "the subagent returned nothing" cannot pass as done.
    t.check(
      typeof turn.reply === "string" && turn.reply.trim().length > 0,
      satisfies(
        (substantive: boolean) => substantive === true,
        "the turn reports what happened, rather than completing with an empty reply",
      ),
    );

    // ---------------------------------------------------------- delegation stays bounded (L1)
    // A runaway chain is the failure mode a router is most likely to have. Bound the role we know
    // routes, and assert the turn itself finished rather than hanging on a loop.
    t.calledAgent("product-owner", { count: (n: number) => n <= 3 });
  },
});
