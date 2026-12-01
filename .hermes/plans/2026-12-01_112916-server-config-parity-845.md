# #845 — The core must supply the server's config, its environment, and its workload namespace

**Issue:** [#845](https://github.com/ricardoblackskye/agent-eve/issues/845) — _The TS provisioning core leaves the
server unable to start: OPENSANDBOX_INSECURE_SERVER and the config mount are not set._

**Branch:** `fix/845-server-config-parity` (cut from `origin/main @ dbf9530`)

## The gap, measured on this branch

#825 fixed the gateway values and the server now passes config **validation** — the `[ingress] mode = "gateway"`
block renders and a gateway pod comes up. It then blocks at the next requirement:

```text
ERROR: opensandbox_server.main: API key startup confirmation failed: Startup blocked:
       server.api_key is empty in non-interactive mode.
       Set OPENSANDBOX_INSECURE_SERVER=YES to acknowledge the risk.
```

The shell path supplies four things the core does not:

| #   | what                                                                                                        | where the shell path does it                                |
| :-- | :---------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------- |
| 1   | writes the server config (`[server] [log] [runtime] [kubernetes] [egress]`)                                 | `bootstrap.sh:144-170`, a heredoc into `.local/config.toml` |
| 2   | mounts it: `--set-file opensandbox-server.configToml=…` + `OPENSANDBOX_CONFIG=/etc/opensandbox/config.toml` | `bootstrap.sh:233,236-237`                                  |
| 3   | acknowledges insecure mode: `OPENSANDBOX_INSECURE_SERVER=YES`                                               | `bootstrap.sh:234-235`                                      |
| 4   | creates the **workload** namespace                                                                          | `bootstrap.sh:174-179`                                      |

Item 4 is not in the issue and is required: the chart creates only the control-plane namespace, the server refuses
to create a sandbox without the workload one, and the failure surfaces as `Create sandbox failed: Namespace not
found: (404)` — on the first sandbox, long after provisioning appeared to succeed.

This is the same defect as #825 one layer along: the two provisioning paths disagree about what a provisioned
cluster is. #825 took the gateway; this takes the server's own startup and workload requirements.

## Decisions this plan makes

**The core writes its own config; it does not read the shell path's.** The shell path's file lives at
`.local/config.toml` and is only written _by running `bootstrap.sh`_ — so a core that read it would depend on the
other path having run, which is the dependency this issue exists to remove. The core writes
`.data/sandbox-server-config.toml` under its workspace, derived from values it can justify: the workload namespace,
the `execd`/`egress` images resolved from the committed lock (not hard-coded, since the lock is what the core
already verifies), and the create timeout. `.data/` is the core's existing state directory and is gitignored,
which `.local/` is not — see #826.

**The insecure acknowledgement is a named decision, not a default (`AC3`).** `OPENSANDBOX_INSECURE_SERVER=YES`
disables an authentication check, so where it comes from must be visible. The design:

- if an API key is supplied (`OPEN_SANDBOX_API_KEY`, which `.env.example` already documents for the client side),
  the config carries `server.api_key` and **no acknowledgement is passed** — the secure path;
- otherwise the acknowledgement is passed from a named constant in the new module, with the risk recorded beside
  it, and the CLI reports which of the two it chose.

That is deliberately stronger than `bootstrap.sh`, which always disables the check. A reader of this core can see
which mode a run used; a reader of the shell path cannot.

**The workload namespace is created idempotently**, in the same
`kubectl create namespace … --dry-run=client -o yaml | kubectl apply -f -` form the shell path uses — no
detector, because a create-or-apply is idempotent by construction and this repository has already removed one
broken detector.

## Tests, written first

- **RED 1** — the argv carries `--set-file opensandbox-server.configToml=<path>` and the two environment values.
  Fails today: the core passes none of them.
- **RED 2** — the core writes a config containing the sections the server validates (`[server]`, `[runtime]`,
  `[kubernetes]`, `[egress]`), with the workload namespace and the execd/egress images taken from the lock rather
  than literals. Fails today: nothing writes a config.
- **RED 3** — an API key, when supplied, appears as `server.api_key` and the acknowledgement is **not** passed;
  without one, the acknowledgement is passed and reported. This is the AC3 decision, pinned.
- **RED 4** — the workload namespace is created, idempotently, in the same form as the shell path.
- **GREEN** — a `sandbox-server-settings` module beside `sandbox-gateway-settings`, and the deploy stage using it.

## Verification, and it is the point this time

The unit tests prove the argv and the config content. The claim being made is _"`df:sandbox-up` produces a server
that starts"_, which only a cluster can answer — and the same run should then be able to create a sandbox, which
is what item 4 exists for:

```text
npm run df:sandbox-up                       # must exit 0, not 12
kubectl -n opensandbox-system get deploy opensandbox-server   # must read 1/1
npm run df:sandbox-smoke                    # the first sandbox: proves the workload namespace too
```

`df:sandbox-smoke` has its own known failure (`command did not return 42; stdout was ""`), so if it fails
identically it is that pre-existing condition rather than this change — I will check the shape rather than assume.

## Out of scope

- **#826** (`.local/` not gitignored). This change removes the core's _need_ for that directory; whether the
  directory should be ignored is #826's.
- Images being loaded into minikube by the core (the vendor script instructs the operator), and the node's memory
  sizing, both recorded on #825's PR.
- `bootstrap.sh` itself: it is the R4b-ii proof harness and stays as it is.

## Acceptance criteria mapping

| #845 AC                                              | how this branch answers it                                                                             |
| :--------------------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| AC1 — a server that passes startup                   | the config mount, the two environment values, and the acknowledgement                                  |
| AC2 — the config-mount parity decided explicitly     | the core writes and passes its own config; reading the shell path's is rejected above, with the reason |
| AC3 — the acknowledgement is a named, visible choice | key ⇒ no acknowledgement; no key ⇒ a named constant, reported by the CLI                               |
| AC4 — a test pins the values                         | RED 1-4, in #825's shape                                                                               |
