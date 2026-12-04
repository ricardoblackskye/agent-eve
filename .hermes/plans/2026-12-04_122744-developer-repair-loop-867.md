# Developer feedback loop — implementation plan

**Issue:** #867. **Branch:** `feat/867-developer-repair-loop`, cut from `fix/863-findings-reconciliation` (which carries #816 + #863 + #866). **Status:** plan for review — no code yet.

## Why

The #816 review rounds publish findings and gate the Definition of Done, but the pilot wires `repair: async () => null` (`scripts/dark-factory-runner.ts`), so a blocking finding **parks for a human** instead of dispatching the Developer. Both pilots ended exactly there: WebFeedPOC#305 and #307 each stopped at a Tester blocking finding ("no test added for the new footer text") that nothing acted on. The Developer never sees the feedback.

## The contract (#867)

When a pass returns `repair-required`, the Developer is dispatched with the findings and must respond to **every** finding:

- **address** — make the change the finding asks for; or
- **explain** — post why it cannot be addressed, with the evidence (the constraint, the trade-off); or
- **refute** — where the finding is wrong, say so with the evidence.

The response is published on the PR/issue, not only in a log. A finding that is neither addressed nor explained still blocks.

## Where the seam already is

- `agent/lib/dark-factory/review-runner.ts` — `repair: (report: ReviewPassReport) => Promise<{ revision: ReviewRevision } | null>`; `null` means no new revision was produced.
- `agent/lib/dark-factory/review-round.ts` — `runReviewRounds` calls `repair(first)` only on `repair-required`, then re-reviews the returned revision as pass 2, bounded by `maxPasses` (the pilot sets 2).
- `scripts/dark-factory-runner.ts` (the pilot wiring, inside the coding phase) — the sandbox, `workspaceTools`, `prWriter`, `issueWriter`, `governor`, `runHistory` and the model are all in scope, the branch is already pushed and the draft PR already open.

## Design

1. **`runDeveloperRepair(deps, { report })`** — a new module `agent/lib/dark-factory/developer-repair.ts`. Pure deps (model, workspace, governor, now) so it is unit-testable with a fixture model, mirroring `runReviewWorker`.
2. **Input** — the **blocking** findings (role, severity, finding, cause, owner, location) and the revision diff. Only blocking findings dispatch a repair; advisory findings are published and do not.
3. **The response is per-finding and structured** — for each finding the model returns a disposition (`addressed` | `explained` | `refuted`) and its text. A finding with no disposition is a gap the runner names rather than hides.
4. **Publication** — the runner posts one comment: every finding with its disposition and the Developer's text, plus the files changed. Rendered deterministically from the structured response, not from model prose, so the contract stays legible.
5. **New revision** — the repair commits and pushes inside the sandbox (the same path the coding loop uses) and returns the new `headSha`, so `runReviewRounds` re-reviews it as pass 2.
6. **Fail-closed** — a repair that produces no revision returns to `manual-review`; an unaddressed, unexplained finding is re-found by pass 2 and parks. The loop never exceeds `maxPasses`.

## Tasks

1. **T1 — the repair worker.** `runDeveloperRepair` with a fixture model. RED tests: every blocking finding gets a disposition; a finding with no disposition is reported as a gap; a report with no blocking findings does not dispatch.
2. **T2 — the per-finding response contract.** The prompt and schema (disposition + text per finding). RED test: an unaddressed, unexplained finding is surfaced, not silently dropped.
3. **T3 — publication.** Render and post the per-finding response. RED test: the rendering is deterministic and names every finding.
4. **T4 — pilot wiring.** Replace `repair: async () => null` with the real repair (commit + push inside the sandbox, return the new revision). Test the wiring with fakes.
5. **T5 — fail-closed.** RED tests: a repair producing no revision returns `manual-review`; the loop cannot exceed `maxPasses`.

## Out of scope

- The reviewer lenses themselves (#816).
- The AC-matrix / DoD verification defect (#865) — the reason the DoD still reports FAIL after a passing unit suite.
- Re-opening the review contract (#863, #866).

## Verification

- `npx vitest run tests/dark-factory`, `npx tsc -p tsconfig.json --noEmit`, cspell.
- **Live:** a WebFeedPOC pilot on a small issue where a lens raises a blocking finding — the Developer must respond to it (a change or an explanation), and the response must be readable on the PR.
