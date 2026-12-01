# 0108 - Tracing is fail-open, so provisioning the key is part of the feature

Date: 2026-12-01

Status: Accepted

## Context

`agent/instrumentation/langsmith.ts` resolves to `disableInstrumentation()` when `LANGSMITH_API_KEY` is absent or
blank. That is deliberate and older than this decision: a tracing misconfiguration must not fail a user's turn or a
Dark Factory run, because the factory's job is to ship the story and a trace is an observability convenience.

The cost of that posture is a failure mode with no signal. One missing key silences **the authored destination** - the LangSmith project - across **every** surface in that
environment at once - chats, the deployed dispatch, the evals - and nothing errors, logs or degrades: the
application behaves exactly as it did before tracing existed. An operator looking at an empty project cannot tell
"nothing was configured" from "something is broken".

## Decision

Keep fail-open, and treat the key as part of the feature rather than as an infrastructure detail. Concretely:

- the key is documented where an operator will meet it, together with the fact that its absence is silent;
- verifying it per environment is part of the work that lands tracing, not a follow-up - Production and Preview are
  separate environments and each needs its own answer;
- diagnosing "there are no traces" starts at the key, before any theory about the harness, the surface, or the
  agent.

We do not make tracing fail-closed. Turning a missing observability key into a failed chat would trade a silent
inconvenience for an outage, which is the opposite of what this control is for.

## Consequences

- An environment without the key is byte-identical in behaviour to one from before tracing existed, which keeps the
  blast radius of a tracing bug at zero.
- A tracing regression can hide behind a missing key: the first question when traces are absent is which
  environment and whether the key is provisioned there.
- The failure is therefore surfaced in prose, in the docs and the issue record, because it cannot be surfaced in
  code without giving up the fail-open posture.
