# A review lens must be able to complete — implementation plan

**Issue:** #866. **Branch:** `feat/816-review-rounds` — the review-rounds feature is unmerged, so this defect in its worker is fixed on the feature branch (as R4b was). **Status:** implemented, awaiting review.

## Why we are doing this

On the #816 review-rounds pilot a named lens intermittently returned `incomplete-response`: WebFeedPOC#303 (the Tester) and WebFeedPOC#305 (the Code Reviewer, revision `b17c8cbe68e1`, draft PR #306). Because an incomplete lens can never be a clean pass, a **correct** change could not reach a clean verdict — and once the repair loop lands (R2/T4) it could not reach the repair branch either. Two defects: the completion guard collapsed four distinct failure shapes into one opaque reason, and the step budget was smaller than the findings budget.

## The defects

1. **The step budget could not express the findings budget.** `MAX_STEPS = 4` vs `MAX_FINDINGS = 20`. The model reports one finding per tool-call step, so completing needs `findings + 1` steps — a lens reporting four or more findings could *never* complete. That is a contract bug, not model luck.
2. **The guard discarded its diagnostic.** `overflow || finishReason !== "stop" || text.trim() !== "REVIEW_COMPLETE" || unbalanced tool calls` returned one reason and logged nothing, so a repeat was unattributable.

## Change

`agent/lib/dark-factory/review-worker.ts`:

- `MAX_FINDINGS = 6`, `MAX_STEPS = MAX_FINDINGS + 2` — the step budget now covers the findings budget by construction, with one spare step.
- The incomplete result carries a **`detail`** naming the failed condition and its observed values (finishReason + step count, the final-text tail, the unbalanced step, or the overflow).
- The completion marker is checked against the response's **final non-empty line** (`lastNonEmptyLine`), which matches the stated contract ("end with exactly `REVIEW_COMPLETE`") rather than requiring the whole of `result.text` to equal it.
- **Fail-closed is preserved:** an incomplete lens is still never a clean pass, and a truncated report (overflow) still does not read as complete.

## Tests

`tests/dark-factory/review-worker-866.test.ts` (TDD, RED→GREEN):

- a lens that reports **6** findings completes with 6 findings — fails under the old `MAX_STEPS = 4`, passes with the corrected budget;
- a lens that does not end with the marker returns `incomplete-response` **with a `detail`** naming the missing marker.

## Verification

- `npx vitest run tests/dark-factory` — the full Dark Factory suite.
- `npx tsc -p tsconfig.json --noEmit`.
- `npx cspell` on the changed files.
- Live: re-run a WebFeedPOC pilot and confirm no lens returns `incomplete-response` on a small change.
