# orchestrator-routing eval (#890)

**Status:** Proposal — for review. **Branch:** `eval/890-orchestrator-routing`
**Parent:** #889 (eval coverage audit) · **Layer:** L1 structural + L2 contract

---

## 1. The finding this started with

Writing the eval surfaced a defect in the thing it was meant to measure.

`agent/subagents/orchestrator/instructions.md` says:

> Route work to the right agent: **Architect to plan, Developer to implement, Tester to verify.**

`agent/subagents/orchestrator/agent.ts` carries the same promise in its `description` ("routing work to the
Architect, Developer and Tester agents"), and declares **no tools** — description and model only.

**The Architect, Developer and Tester are not subagents.** They are runner-driven classes
(`agent/lib/dark-factory/architect-agent.ts`, `developer-agent.ts`, `tester-agent.ts`) that
`scripts/dark-factory-runner.ts` constructs directly. Only directories under `agent/subagents/` are discoverable and
therefore routable: `orchestrator`, `product-owner`, `release-manager`, `reviewer-code`, `reviewer-security`,
`reviewer-tester`, `sprint-reporter`.

So the orchestrator instructs itself to delegate to three roles that **no tool surface can reach**. An eval written
naively against the instructions would assert routing the agent cannot do; an eval written against what happens would
have to assert that the promise is unkept. Neither is the point of #890 — **this is a finding, not a specification**.

### What is likely true (to confirm, not assume)

The Dark Factory's planning/coding/testing loop is driven by the **runner**, which is a plain process, not an agent
(#847's whole premise: the runner is "the process the harness does not own"). The orchestrator's *real* delegations
are to the declared subagents — most plausibly `product-owner` for the story. If that is the design, the
instructions are simply wrong about three roles, and the fix is a wording change, not a wiring one.

**This needs a decision before the eval is written** — see §3.

## 2. What the eval must pin (L1 structural + L2 contract)

Independent of §1, these hold and are the substance of #890:

- **A named role routes to that subagent.** Drive a request naming a declared subagent (start with
  `product-owner`, which is registered and has an existing eval) and assert the call with
  `t.calledAgent({ count: 1 })` — the matcher, never a string.
- **An unknown role name fails loudly.** Asking for a role that does not exist must produce a refusal or an
  explicit "no such role", not a silent fallback to a different role. Assert `t.calledAgent({ count: 0 })` for
  the non-existent role **and** that the turn reports the problem.
- **No self-delegation and no loop.** `t.calledAgent({ count: 0 })` for the orchestrator itself, and a bounded
  total delegation count so a chain cannot run away.
- **A delegation that returns nothing surfaces as a failure**, not as success.
- **The registered set matches what the instructions name.** Read `/eve/v1/info` and assert every role the
  instructions tell the orchestrator to route to is actually routable — **this is the check that would have caught
  §1**, and it is cheap and deterministic.

## 3. The decision needed

1. **Are the DF roles meant to be subagents?** If yes, §1 is a wiring defect (a much larger change, and not #890's).
   If no — and the runner is the intended driver — the orchestrator's instructions and description should stop
   naming them, and that wording fix is a separate, small issue.
2. **What is the orchestrator's real first delegation?** The eval needs one concrete, honest happy path. My
   assumption is `product-owner`; it should be confirmed rather than encoded on a guess.

## 4. Acceptance criteria

- [ ] The eval exists at `evals/orchestrator-routing.eval.ts`.
- [ ] Assertions use the `eve/evals` matchers (`t.calledAgent`) — **no regex over prose**.
- [ ] Cases: named role routes once; unknown role does not route; no self-delegation; total delegations bounded;
      empty delegation surfaces as failure; **the instructions' role list is a subset of the registered set**.
- [ ] Each case fails against the unfixed behaviour (demonstrated, not asserted).
- [ ] The §1 decision is recorded on #890 before the happy-path case is written.

## 5. Out of scope

- Wiring the DF roles as subagents (if that is the decision, it is its own issue).
- Any change to the runner's orchestration.
- Rewording the orchestrator's instructions — **a separate issue**, filed only once §3.1 is decided.

## 6. Risks and deviations

- **Deviating from #890's literal wording.** The issue says "prove the router sends a named role to that
  subagent". §1 shows the role the instructions name is not a subagent, so the literal reading would encode a
  falsehood. This is a **deviation, flagged rather than taken silently**.
- **Eval flakiness.** Routing is model-mediated, so a case can fail for a phrasing reason. Mitigate by asserting
  structure with the matchers and keeping the prompts to the eval's own fixtures — this is exactly the brittleness
  #889 §2 exists to avoid.
- **Cost.** Each case is a live turn against a model. Keep the case count small and the prompts short.
