/**
 * #845 — the core must supply the server's config, its environment, and its workload namespace.
 *
 * #825 fixed the gateway values, and the server now passes config *validation* — the `[ingress] mode = "gateway"`
 * block renders and a gateway pod comes up. It then blocks at the next requirement:
 *
 *   ERROR: opensandbox_server.main: API key startup confirmation failed: Startup blocked:
 *          server.api_key is empty in non-interactive mode.
 *          Set OPENSANDBOX_INSECURE_SERVER=YES to acknowledge the risk.
 *
 * `bootstrap.sh` supplies four things the core does not, and the fourth is not in the issue:
 *
 *   1. it writes the server config ([server] [log] [runtime] [kubernetes] [egress]) into .local/config.toml;
 *   2. it mounts it: --set-file opensandbox-server.configToml=… and OPENSANDBOX_CONFIG=/etc/opensandbox/config.toml;
 *   3. it acknowledges insecure mode: OPENSANDBOX_INSECURE_SERVER=YES;
 *   4. it creates the WORKLOAD namespace, which the chart deliberately does not, and without which the first
 *      sandbox fails "Namespace not found: (404)" — long after provisioning appeared to succeed.
 *
 * These are unit tests: an injected exec records every argv, so there is no cluster, no Docker and no network.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  provisionSandbox,
  type ExecFn,
} from "../../agent/lib/dark-factory/sandbox-provisioning";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

interface Recorded {
  command: string;
  args: string[];
}

const IMAGE_EXECD = "registry.example/opensandbox/execd:release-1.1.1";
const IMAGE_EGRESS = "registry.example/opensandbox/egress:release-1.1.1";
const WORKLOAD_NAMESPACE = "opensandbox";
const API_KEY = "api-key-under-test";

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function makeArtifacts(): string {
  const dir = tempDir("df-prov-845-");
  const cache = join(dir, "cache");
  mkdirSync(cache, { recursive: true });
  for (const index of [0, 1])
    writeFileSync(join(cache, `image-${index}.tar`), "not a real image");
  writeFileSync(
    join(dir, "artifacts.lock.json"),
    JSON.stringify({
      chart: {
        path: "vendor/opensandbox-charts/opensandbox",
        version: "1.2.0",
        source: "https://example.invalid",
      },
      crds: { path: "vendor/opensandbox-crds" },
      images: [
        { ref: IMAGE_EXECD, digest: `sha256:${"a".repeat(64)}` },
        { ref: IMAGE_EGRESS, digest: `sha256:${"b".repeat(64)}` },
      ],
      binaries: [
        {
          name: "docker",
          versionConstraint: ">=20.10.0",
          required: true,
          acquiredBy: "operator",
          probe: { command: "docker", args: ["version"] },
          fix: "Start Docker Desktop.",
        },
        {
          name: "kubectl",
          versionConstraint: ">=1.28.0",
          required: true,
          acquiredBy: "operator",
          probe: { command: "kubectl", args: ["version", "--client"] },
          fix: "Install kubectl.",
        },
        {
          name: "helm",
          versionConstraint: ">=3.14.0",
          required: true,
          acquiredBy: "operator",
          probe: { command: "helm", args: ["version", "--short"] },
          fix: "Install helm.",
        },
        {
          name: "python",
          versionConstraint: ">=3.10.0",
          required: true,
          acquiredBy: "operator",
          probe: { command: "python", args: ["--version"] },
          fix: "Install Python 3.",
        },
      ],
    }),
  );
  return dir;
}

function recorder() {
  const calls: Recorded[] = [];
  const exec: ExecFn = async (command, args) => {
    calls.push({ command, args: [...args] });
    return { code: 0, stdout: "v99.99.99", stderr: "" };
  };
  return { calls, exec };
}

async function runProvision(options: {
  serverConfigFile?: string;
  serverApiKey?: string;
}): Promise<{
  calls: Recorded[];
  configFile: string;
}> {
  const artifactsDir = makeArtifacts();
  const configFile =
    options.serverConfigFile ?? join(tempDir("df-cfg-"), "config.toml");
  const { calls, exec } = recorder();
  const result = await provisionSandbox({
    artifactsDir,
    workspaceDir: process.cwd(),
    stateFile: join(artifactsDir, "state.json"),
    cluster: "minikube",
    forwardPort: 18082,
    exec,
    reachSandbox: async () => true,
    runVaultProof: async () => true,
    startForward: async () => async () => {},
    gatewayKeyFile: join(tempDir("df-key-"), "key.json"),
    serverConfigFile: configFile,
    ...(options.serverApiKey === undefined
      ? {}
      : { serverApiKey: options.serverApiKey }),
  });
  expect(
    result.ok,
    "the core refused the run - a refusal makes every assertion below vacuous",
  ).toBe(true);
  return { calls, configFile };
}

/** The recorded `helm upgrade --install` argv, or "" when it never ran. */
function helmArgv(calls: Recorded[]): string {
  const call = calls.find((entry) =>
    [entry.command, ...entry.args].join(" ").includes("upgrade --install"),
  );
  return call ? call.args.join(" ") : "";
}

describe("the provisioning core supplies the server's config, env and workload namespace (#845)", () => {
  it("mounts the server config and sets the environment the server needs", async () => {
    const { calls, configFile } = await runProvision({});
    const argv = helmArgv(calls);

    expect(argv, "no `helm upgrade --install` ran at all").not.toBe("");
    expect(argv).toContain(
      `--set-file opensandbox-server.configToml=${configFile.split("\\").join("/")}`,
    );
    expect(argv).toContain(
      "opensandbox-server.server.env[0].name=OPENSANDBOX_CONFIG",
    );
    expect(argv).toContain(
      "opensandbox-server.server.env[0].value=/etc/opensandbox/config.toml",
    );
  });

  it("writes a config the server validates, with the images the lock verifies", async () => {
    const { configFile } = await runProvision({});
    expect(
      existsSync(configFile),
      "no config was written, so --set-file points at nothing",
    ).toBe(true);
    const config = readFileSync(configFile, "utf8");

    for (const section of [
      "[server]",
      "[runtime]",
      "[kubernetes]",
      "[egress]",
    ]) {
      expect(config, `missing ${section}`).toContain(section);
    }
    // the workload namespace the server will create sandboxes in - and which the chart does not create
    expect(config).toContain(`namespace = "${WORKLOAD_NAMESPACE}"`);
    // images come from the lock the core already verifies, not from literals that can drift from it
    expect(config).toContain(`execd_image = "${IMAGE_EXECD}"`);
    expect(config).toContain(IMAGE_EGRESS);
  });

  it("uses an API key when one is given, and does NOT disable authentication", async () => {
    const { calls, configFile } = await runProvision({ serverApiKey: API_KEY });
    const config = readFileSync(configFile, "utf8");

    expect(config).toContain(`api_key = "${API_KEY}"`);
    // the secure path: a key is configured, so the insecure acknowledgement must not be passed at all
    expect(helmArgv(calls)).not.toContain("OPENSANDBOX_INSECURE_SERVER");
  });

  it("acknowledges insecure mode explicitly when no key is given", async () => {
    const { calls, configFile } = await runProvision({});
    const argv = helmArgv(calls);
    const config = readFileSync(configFile, "utf8");

    expect(argv).toContain("OPENSANDBOX_INSECURE_SERVER");
    expect(argv).toContain("YES");
    // and it is not smuggled in as an api_key value
    expect(config).not.toMatch(/api_key\s*=\s*"\S+"/u);
  });

  it("creates the workload namespace, which the chart does not", async () => {
    const { calls } = await runProvision({});
    const apply = calls.filter(
      (entry) => entry.command === "kubectl" && entry.args[0] === "apply",
    );
    expect(
      apply.length,
      "the workload namespace was never applied",
    ).toBeGreaterThan(0);

    const manifestPath = apply[0].args[apply[0].args.indexOf("-f") + 1];
    expect(
      existsSync(manifestPath),
      `the applied manifest does not exist: ${manifestPath}`,
    ).toBe(true);
    const manifest = readFileSync(manifestPath, "utf8");
    expect(manifest).toContain("kind: Namespace");
    expect(manifest).toContain(`name: ${WORKLOAD_NAMESPACE}`);
  });

  it("passes the config path in a form helm can actually parse (#845)", async () => {
    // Observed on a real cluster, and it is why the first run failed with `helm upgrade --install failed`:
    // cspell:disable-next-line - a verbatim helm error: helm ate the path's backslashes
    //   Error: failed parsing --set-file data: open C:Userscuillagent-eve.datasandbox-server-config.toml
    // helm parses --set-file VALUES with the same escaping rules as --set, so a Windows path's backslashes
    // are eaten. bootstrap.sh records the same trap: helm is a native Windows binary and the path must be
    // handed to it in the mixed form (C:/Users/...).
    const windowsStyle = join(tempDir("df-cfg-win-"), "config.toml");
    const { calls } = await runProvision({ serverConfigFile: windowsStyle });
    const setFile = helmArgv(calls).match(/--set-file \S+/u)?.[0] ?? "";
    expect(setFile, "no --set-file was passed").not.toBe("");
    expect(setFile).toContain(windowsStyle.split("\\").join("/"));
    expect(
      setFile,
      "a backslash in a --set-file value is eaten by helm and the file is not found",
    ).not.toContain("\\");
  });
});
