/**
 * #845 — the server's own settings: its config file, the environment that points at it, and the acknowledgement
 * that lets it start without an API key.
 *
 * `bootstrap.sh` supplied all of this by hand and the TS core supplied none of it, so `df:sandbox-up` produced a
 * server that refused to start:
 *
 *   ERROR: opensandbox_server.main: API key startup confirmation failed: Startup blocked:
 *          server.api_key is empty in non-interactive mode.
 *          Set OPENSANDBOX_INSECURE_SERVER=YES to acknowledge the risk.
 *
 * The acknowledgement is a **named decision rather than a default**, because `OPENSANDBOX_INSECURE_SERVER=YES`
 * disables an authentication check:
 *
 *   - **an API key is supplied** -> the config carries `server.api_key` and the acknowledgement is NOT passed.
 *     This is the secure path, and it is stronger than `bootstrap.sh`, which always disables the check.
 *   - **no key** -> the acknowledgement is passed explicitly from {@link INSECURE_SERVER_VALUE}, and whoever reads
 *     the run can see that it was used rather than having to infer it from the shell path.
 */

/** The namespace sandboxes are created in. The chart creates the control plane's, never this one. */
export const WORKLOAD_NAMESPACE = "opensandbox";

/** Where the chart mounts the config inside the server pod. */
export const SERVER_CONFIG_MOUNT_PATH = "/etc/opensandbox/config.toml";

/** The server refuses to start without a key unless this is set - it disables an authentication check. */
export const INSECURE_SERVER_VALUE = "YES";

/**
 * Raised from the 60s default, as `bootstrap.sh` does: the egress sidecar needs roughly 20-40s to pass its
 * readiness probe, so the default times out on a cold cluster.
 */
export const SANDBOX_CREATE_TIMEOUT_SECONDS = 300;

export interface ServerConfigInput {
  /** The `execd` image, resolved from the committed lock rather than a literal that can drift from it. */
  readonly execdImage: string;
  /** The `egress` image, likewise from the lock. */
  readonly egressImage: string;
  /** When supplied, the secure path: the server authenticates and no acknowledgement is needed. */
  readonly apiKey?: string;
  /** Sandbox workload namespace. Defaults to WORKLOAD_NAMESPACE. */
  readonly namespace?: string;
}

/**
 * Render the server's `config.toml`.
 *
 * The sections are the ones the server validates at startup and the ones `bootstrap.sh` writes. An omitted
 * `api_key` is deliberate: it means "no key configured", and the caller pairs that with the acknowledgement.
 */
export function renderServerConfig(input: ServerConfigInput): string {
  const namespace = input.namespace ?? WORKLOAD_NAMESPACE;
  return [
    "[server]",
    'host = "0.0.0.0"',
    "port = 80",
    ...(input.apiKey === undefined ? [] : ['api_key = "' + input.apiKey + '"']),
    "",
    "[log]",
    'level = "INFO"',
    "",
    "[runtime]",
    'type = "kubernetes"',
    'execd_image = "' + input.execdImage + '"',
    "",
    "[kubernetes]",
    'kubeconfig_path = ""',
    'namespace = "' + namespace + '"',
    "informer_resync_seconds = 300",
    "informer_watch_timeout_seconds = 60",
    'workload_provider = "batchsandbox"',
    'batchsandbox_template_file = "/etc/opensandbox/example.batchsandbox-template.yaml"',
    "sandbox_create_timeout_seconds = " + SANDBOX_CREATE_TIMEOUT_SECONDS,
    "",
    "[egress]",
    'image = "' + input.egressImage + '"',
    'mode = "dns+nft"',
    "",
  ].join("\n");
}

/**
 * A path in the form helm can parse inside a `--set-file` VALUE.
 *
 * helm applies `--set` escaping rules to the value, so a Windows path loses its backslashes and the file is
 * not found - observed on a real cluster as `failed parsing --set-file data: open
 // cspell:disable-next-line - a verbatim helm error: helm ate the path's backslashes
 * C:Userscuillagent-eve.datasandbox-server-config.toml`. `bootstrap.sh` records the same trap: helm is a
 * native Windows binary and the path must be handed to it in the mixed form (`C:/Users/...`).
 */
export function helmValuePath(path: string): string {
  return path.split("\\").join("/");
}
/**
 * The helm argv that mounts the config and sets the server's environment.
 *
 * The config-path entry is always present; the acknowledgement entry only when a key was not supplied, in the
 * same order `bootstrap.sh` passes them.
 */
export function serverHelmArgs(input: {
  readonly configFile: string;
  readonly acknowledgedInsecure: boolean;
}): string[] {
  const values = [
    "opensandbox-server.server.env[0].name=OPENSANDBOX_CONFIG",
    "opensandbox-server.server.env[0].value=" + SERVER_CONFIG_MOUNT_PATH,
    ...(input.acknowledgedInsecure
      ? [
          "opensandbox-server.server.env[1].name=OPENSANDBOX_INSECURE_SERVER",
          "opensandbox-server.server.env[1].value=" + INSECURE_SERVER_VALUE,
        ]
      : []),
  ];
  return [
    "--set-file",
    "opensandbox-server.configToml=" + helmValuePath(input.configFile),
    ...values.flatMap((value) => ["--set", value]),
  ];
}

/**
 * A Namespace manifest, so the namespace is created by an apply rather than by a detector.
 *
 * `kubectl apply` is create-or-update, so repeating it is idempotent by construction - the property
 * `bootstrap.sh` gets from `create --dry-run=client -o yaml | apply -f -`, which the core cannot copy because its
 * `exec` has no stdin.
 */
export function workloadNamespaceManifest(namespace: string): string {
  return [
    "apiVersion: v1",
    "kind: Namespace",
    "metadata:",
    "  name: " + namespace,
    "",
  ].join("\n");
}
