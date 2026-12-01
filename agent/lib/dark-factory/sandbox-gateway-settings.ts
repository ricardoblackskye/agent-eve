/**
 * #825 — the gateway values the TS provisioning core must set, and the key ring they share.
 *
 * `bootstrap.sh` hand-sets these and `df:sandbox-up` set none of them, so the two paths disagreed about what a
 * provisioned cluster is. This module is the single source both the core and its tests read from, so the served
 * host and the announced host cannot drift apart inside one path.
 *
 * The chart's own comment is the specification: "When enabled, also announce it from the server by setting
 * `opensandbox-server.server.gateway.*`". `bootstrap.sh:224-232` shows the exact shape, including that the
 * signing key is declared as `secureAccess.activeKey` plus `keys[].key_id`/`keys[].key` — **not** `keyId`/`key`,
 * which maps to nothing and leaves the server in `[ingress] mode="direct"`.
 *
 * The key ring is a shared secret: the server signs the route token with it and the gateway verifies with it, so
 * two different keys authenticate nothing. It is generated once and persisted rather than regenerated per run,
 * because rotating it against an already-running cluster stops authentication working for no visible reason.
 * There is deliberately no detector: this repository removed one already, recording that "a broken detector is
 * worse than no detector".
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";

/** The address the gateway is served on and announced as. bootstrap.sh defaults the same way. */
export const DEFAULT_GATEWAY_ADDRESS = "opensandbox.example.com";

/** How the signed route token is carried. Set explicitly rather than inherited, so it cannot move under us. */
export const GATEWAY_ROUTE_MODE = "header";

/** The persisted key material, shaped as the chart declares it. */
export interface GatewayKeyRing {
  /** One character in `[0-9a-z]`, matching bootstrap.sh's `KEYID`. */
  readonly keyId: string;
  /** The HMAC-SHA256 signing key the gateway verifies with. Never a bearer token. */
  readonly key: string;
}

function isRing(value: unknown): value is GatewayKeyRing {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { keyId?: unknown; key?: unknown };
  return (
    typeof candidate.keyId === "string" &&
    candidate.keyId.length > 0 &&
    typeof candidate.key === "string" &&
    candidate.key.length > 0
  );
}

/**
 * Read the key ring, generating and persisting it on first use.
 *
 * Idempotent by construction rather than by detection: a file that parses is used as-is, and one that does not
 * parses is replaced. A re-run therefore never rotates a key that is already deployed.
 */
export function loadOrCreateGatewayKeyRing(file: string): GatewayKeyRing {
  if (existsSync(file)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (isRing(parsed)) return parsed;
    } catch {
      // an unreadable or corrupted file is replaced below rather than silently trusted
    }
  }

  const ring: GatewayKeyRing = {
    keyId: randomBytes(1).toString("hex").slice(0, 1),
    // standard base64, NOT base64url: the server validates this field and refuses to boot on anything
    // else ("key is not valid base64"), which crashloops the control plane. Observed on a real cluster.
    key: randomBytes(32).toString("base64"),
  };
  mkdirSync(dirname(file), { recursive: true });
  // 0600: the key verifies gateway authentication, so it is not world-readable
  writeFileSync(file, `${JSON.stringify(ring, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return ring;
}

/**
 * The `--set` values for one `helm upgrade --install`, in the order bootstrap.sh passes them.
 *
 * Both charts are enabled together on purpose: enabling only the gateway chart leaves the server announcing
 * nothing, which is a cluster that looks provisioned while no client is ever routed.
 */
export function gatewayHelmValues(input: {
  readonly address: string;
  readonly ring: GatewayKeyRing;
}): string[] {
  const { address, ring } = input;
  return [
    "opensandbox-server.server.gateway.enabled=true",
    `opensandbox-server.server.gateway.host=${address}`,
    `opensandbox-server.server.gateway.gatewayRouteMode=${GATEWAY_ROUTE_MODE}`,
    `opensandbox-server.server.gateway.secureAccess.activeKey=${ring.keyId}`,
    `opensandbox-server.server.gateway.secureAccess.keys[0].key_id=${ring.keyId}`,
    `opensandbox-server.server.gateway.secureAccess.keys[0].key=${ring.key}`,
    "ingress-gateway.enabled=true",
    `ingress-gateway.gateway.secureAccess.keys[0].key_id=${ring.keyId}`,
    `ingress-gateway.gateway.secureAccess.keys[0].key=${ring.key}`,
  ];
}

/** The `--set`/value argv pairs, ready to spread into a helm invocation. */
export function gatewayHelmArgs(input: {
  readonly address: string;
  readonly ring: GatewayKeyRing;
}): string[] {
  return gatewayHelmValues(input).flatMap((value) => ["--set", value]);
}
