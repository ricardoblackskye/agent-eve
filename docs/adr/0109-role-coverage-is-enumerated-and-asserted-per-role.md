# 0109 - Role coverage is enumerated from the declarations and asserted per role

Date: 2026-12-04

Status: Accepted

## Context

0107 made the tracing destination a single declaration every surface inherits, and 0108 made a missing key a
first-class part of the feature. Both are enforced by a guard, and that guard reads **surfaces**: it fails when a
file declares its own destination or disables the declared one.

Its own plan says what that leaves open, in as many words: "This is not a role-level span assertion." A surface
scan cannot answer the question #847 actually asks - is every role the factory runs visible in a trace - and it
cannot fail for the reason that matters. The repo's only declared role list named four subagents while the tree held
six; two roles were invisible to the one place their names appeared, and nothing went red.

Two mechanisms carry a role's identity, and they are not interchangeable:

- the **runner** makes its own model calls, so only there can a role be stamped by hand. It carried
  `functionId: "architect" | "developer"` as two inline string literals;
- the **subagents** are driven by Eve's harness, which stamps `gen_ai.agent.name` on the activation and model spans
  from the agent's own definition, and `node_modules/eve/dist/src/public/definitions/agent.d.ts` instructs authors
  not to write a `name` field. The directory is the identity.

A rule held at the call site is a rule nobody can enumerate, and a rule held in a hand-maintained list is one that
already drifted once.

## Decision

Roles are enumerated from the tree, and each is asserted to be traceable.

- One seam names the roles the runner drives (`agent/lib/instrumentation/role-telemetry.ts`): a canonical list and
  a helper returning the telemetry that carries the role as `functionId`, with content off. The runner's call sites
  consume it; a hand-written telemetry object is a failure.
- A subagent role is **derived** from its declaration path (`subagentRole`), which is the rule Eve already applies.
  The repo does not author role names for that path: doing so would duplicate the framework's identity and drift
  from it.
- The guard reads `agent/subagents/*` from disk, so a subagent added later appears without editing the test, and it
  checks the declared list in both directions - a role on disk that no list names, and a name with no declaration,
  are both failures.

## Consequences

- Adding a subagent needs no tracing work: Eve stamps it. It does need a declaration, because the guard fails
  otherwise - which is the promise #847 makes.
- The guard is a code-level assertion. It does not prove a span reaches the destination at runtime; that needs a
  live destination, and the operator dashboard is the instrument.
- The runner's identity works because the runner is the process the harness does not own. If that changes, the seam
  is where it changes, and the guard goes on asserting the same property.
- The declared list in `tests/subagent-model-source.test.ts` is now cross-checked against the tree, so it cannot
  silently fall behind again. It stays a fixture rather than becoming the source of truth.
