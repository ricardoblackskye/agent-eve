# Runner-level residuals (#902)

**Status:** In progress. **Branch:** `test/902-runner-level-residuals`

## Triage first - what is ALREADY covered

Before writing anything, each of #902's five items was checked against the tree. Three are already covered, and
saying so is the point of the check:

| Item | State |
| --- | --- |
| (4) Environment faults stop the loop | **covered** - `e2e-environment-fault-731.test.ts`, 6 cases over `classifyE2eFailure` (`launchBurst`, `eaccesBurst` -> environment; `importBurst`, `mixed` -> failed) |
| (5) The Architect's plan vs the validator | **covered** - 160 cases; `plan-validator-wiring-770` covers the `context.files` wiring |
| (1) Preservation refusal surfaces | **in the wrong place** - the refusal is in the RUNNER (`runner.ts:2035`), not in `runCodingLoop`. The guard's arithmetic has 12 cases; the runner call site is not driven here. Left as a runner-level item. |

## What this change pins

**(2) The trailing-newline decision, resolved and recorded.** `assessPreservation` counts **non-blank lines** via
`split(/\r?\n/).map(trim).filter(non-empty)`, so an edit that only strips a trailing newline removes **zero** lines
and passes the guard. That is consistent with the intermittent pilot observation, and it is now a **test** rather
than a note - so a future tightening of the guard is a deliberate change with a failing test to update.

**(3) The Tester's evidence aggregation.** `createValidationReport` derives `overall` from the three check
statuses, and `PassFail` admits only `pass` or `fail` with errors - there is no "unknown" a failed command could
hide in. Pinned, because the failure mode this guards against is a check that did not run reading as one that
passed.

## Out of scope

- Driving the runner end-to-end. That needs the runner's own harness, and the two write-path guards found on #896 /
  #897 (a read-only path must not reach `write_release_notes` or the gist writer) belong there too.
- Anything already covered above.
