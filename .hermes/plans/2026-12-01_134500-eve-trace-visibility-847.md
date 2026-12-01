# Every call into Eve must be traceable: chats, Dark Factory runs, evals and schedules, with nothing added later able to ship untraced

Issue: #847 - Branch: `feat/847-eve-trace-visibility` - Status: re-measured on eve 1.6.1 (orchestrator-to-LangSmith gap persists; mechanism corrected), revision 3 - awaiting plan approval (GATE 1)

## Goal

**Every call into Eve appears in the tracing destination**, whatever the surface: a general chat in the app, a
deployed Dark Factory dispatch, an eval run, a schedule or channel turn, and the local runner's own calls. One
destination per process, declared once, and a surface or agent added later must not be able to ship untraced.

This revision widens the first draft, which scoped itself to the Dark Factory's roles. The requirement is the wider
one, and the mechanism below is what makes the wider form reachable rather than a per-surface wiring job.

## Which surfaces call Eve

| surface | what serves it | traced today, and why |
|---------|----------------|-----------------------|
| general chat (`app/chat.tsx` to the Eve session API) | the Eve harness in the app | yes in principle - `agent/instrumentation/langsmith.ts` declares the OTel provider, so the harness emits spans - and **only if the environment carries the key** |
| Dark Factory dispatch (a label on a ticket) | the same harness, a different session | same single declaration, same key dependency |
| evals (`evals/*.eval.ts`, the Production Evals workflow) | the deployed app | same path, and therefore a second observable for the same claim |
| schedules and channels (`eve/schedules`, `eve/channels`) | the same harness | same declaration; nothing extra to wire if they are enabled |
| local `eve invoke` / `eve dev` | Eve's own local entry | spans exist (measured); their export to LangSmith is unverified |
| `df:local-run`, the runner | the runner's own modules, not Eve | the runner registers the AI SDK integration itself (#835), so architect and developer appear; the orchestrator and the subagents are **not run in this process at all** |

## What the evidence shows

1. **A local Eve turn produces spans** - `node node_modules/eve/bin/eve.js invoke` then `eve traces` printed
   `operation.name: eve_agent` with the model, token usage and cache counters. The capability works.
2. **Eve enables telemetry only when an instrumentation runtime declares OTel settings.** In
   `node_modules/eve/dist/src/instrumentation/runtime.js`, `bindInstrumentationRuntime` reads
   `getInstrumentationRuntime()?.otelSettings`, calls the AI SDK hook only when defined, resolves its tracer as
   `undefined` otherwise, and builds its AI SDK telemetry config through a helper that returns nothing without
   those settings. A script registering only a global AI SDK integration - which the runner does - sees nothing
   from the harness.
3. **The destination declaration is fail-open on the key.** `agent/instrumentation/langsmith.ts` exports
   `disableInstrumentation()` when `LANGSMITH_API_KEY` is absent. So one missing key silences **every surface in
   that environment at once** - chats, dispatch, evals - which makes the key a first-class part of this issue
   rather than a detail.
4. **The local runner never drives Eve.** `scripts/dark-factory-runner.ts` imports no subagent and no orchestrator,
   which is why a local run shows only architect and developer.

5. **Re-measured on eve 1.6.1 after #851 merged: the orchestrator-to-LangSmith gap persists.** The orchestrator runs in the dev host (the local runner talks to it at `localhost:3000`); the dev host's Nitro plugin installs a **local-only** instrumentation runtime at module load and `registerInstrumentationRuntime` keeps the first install, so that local runtime shadows the authored LangSmith destination. The orchestrator's spans reach the dev host's local store (`.eve/traces`) but not the authored exporter, while the runner's own architect and developer calls reach LangSmith through the runner's separate AI SDK hook. The upgrade did **not** close #847; the runner's direct calls were never the gap. This is Eve-internal runtime ordering, so the repo-side work is the structural guard plus ensuring the key reaches the dev host (the fail-open caveat).

## Root cause

Coverage is decided by three things working together, and any one of them missing produces the same silence:

- **the process must install an instrumentation runtime** - Eve's own entries do, a bare script does not;
- **the declaration must be present** - `agent/instrumentation/` is what the runtime reads;
- **the environment must carry a destination** - without the key the declaration resolves to nothing.

That is why "the orchestrator is missing" is not one bug, and why the fix is proof plus a guard rather than
per-surface wiring: the declaration is already a single file that every Eve surface in a process inherits.

## Intended fix

1. **Establish coverage per surface, with evidence, before changing anything** (T1). For each surface: does a turn
   appear in the destination? Sources of truth: the operator's dashboard (this host's key cannot list sessions - it
   returns 403, so it is not the instrument), the evals and a chat turn as the two observables for the deployed
   path, and a local `eve invoke` with the key set.
2. **Verify the destination is provisioned in each environment.** `LANGSMITH_API_KEY` in Vercel, Production and
   Preview separately. This is an admin step rather than a code change, and it is the single most likely cause of
   the reported silence; it needs exact steps for you to apply, not a guess from me.
3. **Keep one declaration, and prove it is reached.** No per-surface wiring: the fix is to confirm the supported
   seam is used everywhere Eve starts, and never to import framework internals to install a runtime.
4. **Make coverage structural, per surface and per agent.** Guards that fail when something cannot be traced:
   every Eve entry point inherits the declaration, and every `agent/subagents/*/agent.ts` and `agent/agent.ts`
   routes its model through the shared governed seam, because a definition that bypasses that seam is the one that
   would also escape the instrumented path.

## Decisions to settle here, which are the issue's open questions

- **Span naming**: adopt Eve's own convention (`operation.name: eve_agent`) rather than inventing role names, so
  attribution survives an Eve upgrade.
- **Guard shape**: source-level assertions over the entry points and the agent definitions, plus one runtime case
  that uses an injected exporter rather than a live network destination, so the suite stays offline.
- **Explicitly out of scope**: the deployed topology and any attempt to make a local run execute the Eve
  orchestrator. Those are different changes with their own justification.

## ADRs to write with this change

- *Tracing destinations are declared once, at the seam the runtime provides, and inherited by every Eve surface* -
  why we do not wire per surface, and why we never import framework internals to install a runtime.
- *Tracing is fail-open on its destination, so provisioning the key is part of the feature* - (landed as ADR 0107 and ADR 0108 after the rebase onto eve 1.6.1 main; the 0105/0106 numbers are taken by #850/#851). - the failure mode of a
  missing key is silence everywhere, which is easy to mistake for a code defect.

## Tasks, TDD

- **T1, measure, no code**: per-surface evidence, including the key check per environment. Goes into the issue.
- **T2, RED then GREEN**: the coverage guards. RED is a case per Eve entry point and per agent definition, plus a
  CONTROL case proving each assertion can fail. GREEN is whatever the enumeration needs to pass on the real tree.
- **T3**: documentation. The tracing section of the local-runs page states which entry produces Eve spans, what an
  operator should expect per surface, and that a missing key yields silence rather than an error.
- **T4**: the ADRs above, linked from the ADR index.

## Files likely to change

- `tests/dark-factory/*`, the coverage guards and their controls.
- `docs/pages/dark-factory-local-runs.md`, per-surface expectations and the key's fail-open behaviour.
- `docs/adr/NNNN-*.md` plus one index row.
- Possibly `.cspell.json`, if the new prose introduces a term the dictionary lacks.

## Validation

- Each guard fails when its invariant is broken and passes on the real tree, with the CONTROL case proving the
  assertion is not vacuous.
- A chat turn and an eval run both visible in the destination, and a local `eve invoke` with the key set.
- Full suite and type-check green, and the usual local lint gate on every changed file.

## Risks and open questions

- **The measurement and the key check need you.** My key cannot list sessions, and the Vercel environment is yours
  to inspect; I will supply the exact commands and read back whatever you paste.
- **If a surface turns out to be traced already**, this change reduces to guards, docs and the key check, and I will
  say that plainly rather than manufacture work.
- **A framework error worth recording**: `eve invoke` printed a `RunNotSupportedError` about a workflow spec
  version, reporting that the world supports version 6 while the run needs 7. Eve bundles its workflow core under
  `dist/src/compiled/` and declares no `workflow` dependency, and that package is not installed at the root, so this
  reads as a local-invoke path mismatch rather than a repo misconfiguration. It is recorded because a handler that
  errors is one way spans go missing; if the guards and the dashboard both come back clean, it becomes its own
  issue rather than being folded into this one.
- **Rollback**: nothing here changes runtime behaviour. Guards and docs are additive, so a revert is a plain
  `git revert`.

## Release

One release, no split. The change is guards, documentation and two ADRs, and it touches no provisioning, no sandbox
and no deployment setting.
