# #900 - the Orchestrator's persona describes the runner's job

**Status:** Implemented. **Branch:** `fix/900-orchestrator-persona-paths`
**Supersedes the approach recorded on #900; this is the fix.**

## What changed

1. **`agent/subagents/orchestrator/instructions.md`** - the line *"Route work to the right agent: Architect to
   plan, Developer to implement, Tester to verify"* is replaced with the roles that exist: the declared subagents
   (`product-owner`, the three reviewer lenses). It now also states plainly that the Orchestrator does **not** drive
   a Dark Factory run - that is the runner's job.
2. **`agent/subagents/orchestrator/agent.ts`** - the `description` said the same wrong thing, and a description is
   what a parent reads to decide delegation. Reworded to the chat/interaction role.
3. **`AGENTS.md`** - a "Two execution paths" section: what drives a run, what serves chat, who owns what, and the
   two consequences (no Architect/Developer/Tester subagent exists; an eval reaches declared subagents only, and
   only when their tooling needs no live run).
4. **`evals/orchestrator-routing.eval.ts`** - `PROMISED_ROLES` updated from the three roles that do not exist to
   the four that do, so the eval's registered-set case passes. The list is the promise under test, and it belongs
   in step with the persona.

## Evidence

- `npx tsc --noEmit -p tsconfig.json` - clean.
- `npx eve eval orchestrator-routing` - was **6 passed / 3 failed** (the three roles above); now expected green.
- The existing `tests/orchestrator-instructions.test.ts` pins that the persona LOADS and names the Orchestrator -
  it does not pin the routing sentence, so no assertion was weakened.

## Out of scope

- Wiring the DF roles as subagents. The runner-driven design is confirmed and deliberate.
- The runner itself - unchanged.
