# 0105 - A local entry supplies the environment its children need

Date: 2026-12-01

Status: Accepted

The launcher decision still applies. The tracing observations below describe Eve 0.44.4;
[ADR 0106](0106-use-the-public-eve-1-6-runtime-contracts.md) records the Eve 1.6.1 behavior.

## Context

`next dev` loads `.env.local` for the Next process. A dev host spawned beneath it does not load that file for
itself, and Eve's CLI has no env loader of its own, so a variable that lives only in `.env.local` never reaches the
process that runs the agent.

The failure is silent rather than loud. A tracing destination that keys on such a variable is fail-open - it
declares nothing rather than failing a turn - so an operator with a correctly configured file sees an empty project
and no error, and the next hour goes into the harness, the destination and the agent, all three of which work.

Three seams already existed and none of them reached the app's dev entry: `scripts/load-env.ts` loads `.env.local`
then `.env` without overriding what the shell set, `scripts/dark-factory-local-run.ts` calls it "so the child
inherits it", and `next dev`'s own loading covers only the app process itself.

## Decision

The repository's local entry supplies the environment to the processes it starts. `scripts/df-dev.ts` calls
`loadLocalEnv()` once, at the outermost process, and starts the app's dev entry with the working directory at the
repository root and this process's environment inherited. Environment propagates down the process tree, so every
process below sees the same values without each one learning to read a file itself.

The loader fills in only what the shell did not set, so an explicitly exported value - a production DSN, a CI secret
- stays authoritative. The alternative, `node --env-file=.env.local`, is rejected: it hard-fails when the file is
absent, and a clean clone has no such file.

## Consequences

- A local process is configured by the repository rather than by the operator's shell, so one checkout behaves the
  same way on every machine that has the file.
- A missing key still changes nothing: the destination stays fail-open, and the launcher prints the names it
  supplied and never the values, so a setup that would silently declare nothing is at least visible in the log.
- The launcher is inert when it is imported, which is what lets a guard exercise it without starting a server.
- `next start` is not covered. A built local server has the same shape of problem and nothing has measured it yet,
  so it is left to its own issue rather than fixed on a guess.
