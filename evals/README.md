# Evals

## Overview
Eve eval configuration and scenario definitions for deterministic agent smoke testing and health validation.

## Interface
- `evals.config.ts:default` - Eval framework runner configuration via defineEvalConfig
- `smoke.eval.ts:default` - Smoke evaluation definition verifying agent boot and response greeting
- [helpers](./helpers/README.md) - Evaluation helper utilities and response assertion functions

## Invariants
- [evals.config.ts] Configured without an LLM judge model to ensure deterministic execution
- [smoke.eval.ts:test] Issues test greeting, asserts successful completion via t.succeeded(), and checks reply validity using evaluateSmokeReply

## Side Effects
- [smoke.eval.ts:t.send] Dispatches asynchronous test message to local agent runner and receives reply

## Verification
- Run: `npm test`

## What an eval must assert (the coverage bar)

Decided by the eval audit (#889). Every eval added here is expected to meet it.

### Three layers

- **L1 - Structural (deterministic).** The agent *does* the right thing: the expected subagent is invoked, the
  expected tools are called, the turn terminates. Use the `eve/evals` matchers (`t.calledAgent`, `t.calledTool`) -
  not a string.
- **L2 - Contract (deterministic).** The output satisfies its declared shape. Parse it and assert structure; never
  `regex.test(stringify(output))`.
- **L3 - Behavioural (judged).** Only where prose quality *is* the deliverable, against a rubric. The suite
  currently configures **no judge model** (`evals.config.ts`), so no L3 eval exists yet.

### Four rules

1. **Never assert a regex over the reply.** It passes when a word appears anywhere and breaks whenever the wording
   changes. Eight eval rewrites in this repo came from doing exactly this.
2. **A skip is not a pass.** If an eval needs a secret, its absence must be visible rather than silently green.
3. **A test must have a subject.** An assertion that defers entirely to "the framework's own assertion" must name
   what that assertion is, or be deleted.
4. **One eval per role - where an eval can reach the role.** See below.

### What an eval can reach - and what it cannot

An eval drives a real turn, so it reaches **declared subagents only** (`agent/subagents/`), and only when their
tooling needs no live run:

| Subject | Can an eval reach it? |
| --- | --- |
| `orchestrator`, `product-owner` | **yes** - see `orchestrator-routing.eval.ts`, `product-owner-story.eval.ts` |
| `release-manager`, `sprint-reporter` | **reachable but not safe** - their tools write (a repo file; a gist and a comment), so an eval must not drive them |
| `reviewer-code`, `reviewer-security`, `reviewer-tester` | **no** - `read_revision` needs a sandbox keyed by a run id |
| Architect, Developer, Tester | **no** - runner-constructed classes, not subagents; covered by unit and runner-level tests |

**A subagent's internal tool calls are not visible to the parent session** - it runs in a child session. Assert the
delegation (`t.calledAgent`, or the subagent's own name via `t.calledTool`), and pin the role's output contract in
the **tool's own unit test** rather than copying it here.

### Run policy

### A deliberately-red eval must name its owner

An eval that is red **on purpose** - it pins a divergence whose fix is tracked elsewhere - carries a marker as its
first line:

```ts
// known-red: #900 - the persona names roles that are not declared subagents
```

A comment, not a field: `EveEvalDefinition` is `EveEvalInput & { _tag }`, so an extra property is a TypeScript
excess-property error, and a marker must not be able to break the eval it annotates.

`tests/dark-factory/known-red-evals-904.test.ts` fails if a marker names no issue or no reason, and the
`production-evals` job prints the list, so a red run's own log names the issue that owns it. The eval still
**fails** the job - the loud signal stays - and when the issue closes the marker must be removed, which is a
deliberate act rather than a silent drift.

Evals run on **merges to production**, not in the PR gate. Tag them `tags: ["production"]` so
`--exclude-tag production` skips them on pull requests and the `production-evals` job picks them up. A red eval on
the production path is a **post-merge signal** driving a fix or revert - say so when you add one.
