# 0106 - Use the public Eve 1.6 runtime contracts

Date: 2026-12-01

Status: Accepted

## Context

Eve 0.44.4's `invoke` path could not run a local turn because bundled Workflow core required spec 7 while the
fallback world supported 6. Eve 1.6.1 removes `invoke`, the instrumentation discovery flag, the old exporter
content options, and the event-map form of dynamic model selection. Removing the flag alone does not port the app.

## Decision

Pin Eve 1.6.1 with AI SDK 7.0.172. Keep the existing Next development launcher and the authored LangSmith file
under `agent/instrumentation/`. Use `otelIntegration({ exportPolicy })` to redact inputs and outputs on that
destination and retain the exporter transform as a second check. A missing key disables the authored exporter,
not the managed destinations. Do not change process-wide capture policy or Workflow retention here.

Use the public `eve/models` callback before each ordinary governed model call. Await the conversation only when
admission needs it. Never memoize admission: each call still needs its own reservation and settlement.

Use a new chat through `npm run dev`, or the supported `eve eval` client against that app, rather than `invoke`.
The browser chat uses the new hook state and the proxy forwards Eve's stream protocol headers, not arbitrary
upstream headers. The smoke eval reads the returned turn's reply while retaining the existing success and reply assertions.

## Consequences

- A completed smoke turn through Next and the Eve dev host was found in the local trace store and in the payload
  received by a loopback OTLP collector using the real LangSmith exporter. Token metadata survived and neither
  the smoke prompt nor reply appeared in the export. Without a key, a fresh local smoke turn still completed
  and generated local spans. The runner's direct AI SDK hook remains a separate path.
- Eve 1.6.1 seeds managed Agent Runs in both Preview and Production, unlike 0.44.4. The file store is seeded
  in the dev host. Hosted LangSmith and Agent Runs ingestion are separate deployment checks; the local collector
  does not verify either hosted service.
- The 1.6.1 local world opened a new `world.db` and explicitly reported that legacy file-based Workflow runs
  were no longer read; their old files were retained. Back up `.eve/` and use a fresh session after upgrading.
  Do not assume a parked run can resume across the release. Pause work before rollout and keep the previous
  store with the previous version for rollback; revert the dependency upgrade and compatibility port together.

## References

- [Issue #851](https://github.com/ricardoblackskye/agent-eve/issues/851)
- [ADR 0105: launcher and 0.44.4 observations](0105-a-local-entry-supplies-the-environment-its-children-need.md)
