/**
 * #825 — the TS provisioning core must produce the gateway its shell counterpart does.
 *
 * `df:sandbox-up` runs `agent/lib/dark-factory/sandbox-provisioning.ts`, which invoked
 * `helm upgrade --install` with **no `--set` and no `-f`**, so every value came from the committed
 * `vendor/opensandbox-charts/opensandbox/values.yaml` — which ships `ingress-gateway.enabled: false` and inherits
 * the server sub-chart's `gateway.enabled: false`. The canonical path therefore deployed no gateway at all and
 * left the server in `[ingress] mode="direct"`, while `scripts/k8s-vault-proof/bootstrap.sh` hand-set those values
 * and produced one. The two paths disagreed about what a provisioned cluster is.
 *
 * What parity means, taken from the chart's own comment ("When enabled, also announce it from the server by
 * setting `opensandbox-server.server.gateway.*`") and from `bootstrap.sh:224-232`:
 *
 *   - the gateway chart AND the server's announcement, because enabling one without the other is a cluster that
 *     looks provisioned while nothing routes;
 *   - `gatewayRouteMode`, set explicitly rather than inherited from a default that could move;
 *   - a `secureAccess` signing key ring shared by both charts - the server signs with it and the gateway verifies
 *     with it, so two different keys authenticate nothing;
 *   - `gateway.host` from ONE source, so the served host and the announced host cannot drift.
 *
 * The key is the subtle part. Regenerating it per run would rotate the secret against a cluster that may already
 * be running, so a re-run would stop authenticating for no visible reason. Detecting an existing value is the
 * obvious fix and the wrong one - this repository already records paying for that pattern ("a broken detector is
 * worse than no detector"). So it is derived once and persisted, and the third test here pins that.
 *
 * These are unit tests: an injected exec records every argv, so there is no cluster, no Docker and no network.
 */

import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  provisionSandbox,
  type ExecFn,
} from "../../agent/lib/dark-factory/sandbox-provisioning";
import { loadOrCreateGatewayKeyRing } from "../../agent/lib/dark-factory/sandbox-gateway-settings";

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

const IMAGE_A = "registry.example/opensandbox/execd:release-1.1.1";
const IMAGE_B = "registry.example/opensandbox/egress:release-1.1.1";
const GATEWAY_ADDRESS = "opensandbox.example.com";

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** A workspace with the committed lock and a populated cache, as the other provisioning tests build. */
function makeArtifacts(): string {
  const dir = tempDir("df-prov-825-");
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
        { ref: IMAGE_A, digest: `sha256:${"a".repeat(64)}` },
        { ref: IMAGE_B, digest: `sha256:${"b".repeat(64)}` },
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

/** Run the core to completion against the fakes, returning the recorded calls. */
async function runProvision(options: {
  gatewayAddress?: string;
  gatewayKeyFile?: string;
}): Promise<Recorded[]> {
  const artifactsDir = makeArtifacts();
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
    ...options,
  });
  // a refusal would make every assertion below vacuous, so fail loudly here instead
  expect(result.ok, "the core refused the run; see renderProblems").toBe(true);
  return calls;
}

/** The recorded `helm upgrade --install` argv, as one string, or "" when it never ran. */
function helmArgv(calls: Recorded[]): string {
  const call = calls.find((entry) =>
    [entry.command, ...entry.args].join(" ").includes("upgrade --install"),
  );
  return call ? call.args.join(" ") : "";
}

/** Pull the `secureAccess` key material out of an argv, per chart. */
function keyRing(argv: string): { server: string[]; gateway: string[] } {
  const pairs = argv.split(" --set ").join("\n").split("\n");
  const server: string[] = [];
  const gateway: string[] = [];
  for (const pair of pairs) {
    if (pair.includes("opensandbox-server.server.gateway.secureAccess"))
      server.push(pair.trim());
    if (pair.includes("ingress-gateway.gateway.secureAccess"))
      gateway.push(pair.trim());
  }
  return { server, gateway };
}

describe("the provisioning core produces the ingress gateway (#825)", () => {
  it("sets the values the shell path sets, so a provisioned cluster has a gateway", async () => {
    const calls = await runProvision({
      gatewayAddress: GATEWAY_ADDRESS,
      gatewayKeyFile: join(tempDir("df-key-"), "key.json"),
    });
    const argv = helmArgv(calls);

    expect(argv, "no `helm upgrade --install` ran at all").not.toBe("");
    // both halves: the chart that serves, and the server that announces it
    expect(argv).toContain("opensandbox-server.server.gateway.enabled=true");
    expect(argv).toContain("ingress-gateway.enabled=true");
    expect(argv).toContain(
      `opensandbox-server.server.gateway.host=${GATEWAY_ADDRESS}`,
    );
    expect(argv).toContain(
      "opensandbox-server.server.gateway.gatewayRouteMode=header",
    );
  });

  it("shares one signing key ring across both charts", async () => {
    const calls = await runProvision({
      gatewayAddress: GATEWAY_ADDRESS,
      gatewayKeyFile: join(tempDir("df-key-"), "key.json"),
    });
    const argv = helmArgv(calls);
    const ring = keyRing(argv);

    expect(
      ring.server.length,
      "the server's key ring is absent",
    ).toBeGreaterThan(0);
    expect(
      ring.gateway.length,
      "the gateway's key ring is absent",
    ).toBeGreaterThan(0);
    // the server signs with it and the gateway verifies with it - two different keys authenticate nothing
    expect(ring.server.join(" ")).toContain("secureAccess.keys[0].key_id=");
    expect(ring.gateway.join(" ")).toContain("secureAccess.keys[0].key_id=");
    const serverKeyId = /=([^ ]+)$/.exec(
      ring.server.find((p) => p.includes("key_id=")) ?? "",
    );
    const gatewayKeyId = /=([^ ]+)$/.exec(
      ring.gateway.find((p) => p.includes("key_id=")) ?? "",
    );
    expect(serverKeyId?.[1]).toBe(gatewayKeyId?.[1]);
    // and the ring is the active one, or the server never signs with it
    expect(argv).toContain("secureAccess.activeKey=");
  });

  it("does not rotate the sharing key when it runs again", async () => {
    const keyFile = join(tempDir("df-key-"), "key.json");
    const first = keyRing(
      helmArgv(
        await runProvision({
          gatewayAddress: GATEWAY_ADDRESS,
          gatewayKeyFile: keyFile,
        }),
      ),
    );
    expect(
      existsSync(keyFile),
      "the key was not persisted, so a re-run must regenerate it",
    ).toBe(true);
    const second = keyRing(
      helmArgv(
        await runProvision({
          gatewayAddress: GATEWAY_ADDRESS,
          gatewayKeyFile: keyFile,
        }),
      ),
    );

    // a rotated key against an already-running cluster stops authenticating for no visible reason
    expect(second.server).toEqual(first.server);
    expect(second.gateway).toEqual(first.gateway);
  });

  it("takes the announced host from one source, so served and announced cannot drift", async () => {
    const calls = await runProvision({
      gatewayAddress: GATEWAY_ADDRESS,
      gatewayKeyFile: join(tempDir("df-key-"), "key.json"),
    });
    const argv = helmArgv(calls);

    const hosts = argv.match(/gateway\.host=\S+/gu) ?? [];
    expect(hosts.length, "no host was set").toBeGreaterThan(0);
    for (const host of hosts)
      expect(host).toBe(`gateway.host=${GATEWAY_ADDRESS}`);
  });

  it("generates a signing key the server accepts: standard base64, 32 bytes (#825)", () => {
    const file = join(tempDir("df-key-"), "key.json");
    const ring = loadOrCreateGatewayKeyRing(file);
    // The server validates this field as base64 and refuses to boot otherwise:
    //   ingress.secure_access.keys.0.key  Value error, key is not valid base64
    // Observed on a real cluster - base64url (no padding, - and _) crashlooped the control plane.
    expect(ring.key).toMatch(/^[A-Za-z0-9+/]+={0,2}$/u);
    expect(Buffer.from(ring.key, "base64").length).toBe(32);
    expect(ring.keyId).toMatch(/^[0-9a-z]$/u);
  });
});
