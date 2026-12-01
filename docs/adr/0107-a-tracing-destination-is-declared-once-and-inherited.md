# 0107 - A tracing destination is declared once, at the seam the runtime provides, and inherited

Date: 2026-12-01

Status: Accepted

## Context

Eve creates its spans, and configures the AI SDK's telemetry at all, only when an instrumentation runtime declares
OTel settings. In `node_modules/eve/dist/src/instrumentation/runtime.js`, `bindInstrumentationRuntime` reads
`getInstrumentationRuntime()?.otelSettings`, calls the AI SDK hook only when that value is defined, resolves its
tracer as `undefined` otherwise, and builds its telemetry config through a helper that returns nothing without those
settings. A script that registers the AI SDK's global integration - which the local Dark Factory runner does - is
therefore not enough to see anything from the harness.

On Eve 1.6.1 the dev host's Nitro plugin installs a **local-only** runtime (`node_modules/eve/dist/src/internal/nitro/host/local-tracing-runtime-plugin.js`) and `registerInstrumentationRuntime` keeps the first install - so that local runtime shadows the authored destination, and the orchestrator's spans reach the local store but not the authored exporter. That shadowing is Eve-internal and out of scope here; this ADR governs the repo's own rule, not Eve's install order.

The declaration seam is public: an authored `agent/instrumentation/` directory, or `eve dev`'s zero-config default,
both land on the same runtime install. The install itself is internal, and an upgrade may move it.

Two failure modes follow, and neither raises an error:

- a surface - a chat route, a dispatch entry, an eval, a script - declares its own destination, so one path reports
  somewhere else;
- a surface disables the declared destination, so one path reports nowhere.

## Decision

One declaration per process. Surfaces consume it and never make or unmake it: no surface calls `otelIntegration()`,
`disableInstrumentation()`, `registerTelemetry()` or constructs an exporter. A process that needs Eve's spans starts
Eve through a supported entry - the server, `eve dev`, `eve invoke` - and never installs a runtime by importing
framework internals, because that path is not ours to depend on.

The rule is enforced rather than documented: a guard reads the surface files from disk, so a surface added later is
covered without editing a list, and two control cases hand the checker a surface that declares its own destination
and one that disables tracing, so a checker that always answers with an empty list cannot pass.

## Consequences

- Adding a surface needs no tracing work: it inherits the destination.
- The guard catches a code-level bypass; it does not prove that a span reaches the destination at runtime. That
  needs a live destination, and the operator dashboard is the instrument.
- A legitimately separate destination belongs under `agent/instrumentation/`, one file per destination - the
  directory may hold several, which is a declaration site rather than a bypass.
- The local runner's registration in `agent/lib/instrumentation/runner-telemetry.ts` is a declaration site for the
  same reason: it exists precisely because that process never reaches the harness.
