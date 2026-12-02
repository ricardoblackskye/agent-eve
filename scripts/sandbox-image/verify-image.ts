/**
 * #358 — verify that a sandbox built from our image can run the developer loop's TEST STEP.
 *
 * This is the check #354 could not make: the default `python:3.12` image carries neither the
 * repository nor a Node toolchain, so the loop's `npx vitest run` could never run inside the sandbox.
 * This drives the REAL driver code (`createOpenSandboxProvider` + `createLiveSandbox`) against a live
 * OpenSandbox control plane and runs the tests where the loop would run them.
 *
 * #853 — the isolated run commits INSIDE the sandbox, so this also verifies the image carries a real
 * author AND committer identity: it makes a disposable `git commit` (networking off, no host config,
 * no identity env from this harness) and inspects the resulting metadata. In-sandbox git exists only
 * on the vault path, so the provider is created with the vault ENABLED — but NO push credential is
 * provisioned (the `gitPushCredential` dep is omitted), so this check needs no token, spends nothing,
 * and writes nothing to the repository. It proves the IMAGE's identity, not a credential.
 *
 * Prerequisites
 *   - the image built and LOADED into the cluster (see README.md in this directory)
 *   - a port-forward to the control plane:
 *       kubectl -n opensandbox-system port-forward svc/opensandbox-server 18082:80
 *
 * Usage
 *   DF_SANDBOX_ENDPOINT=127.0.0.1:18082 DF_SANDBOX_USE_SERVER_PROXY=1 \
 *     npx tsx scripts/sandbox-image/verify-image.ts \
 *       --image df-sandbox-agent-eve:358 [--command "npx vitest run"]
 *
 * Exit code 0 means the tests executed inside the sandbox; 1 means they did not.
 */
import {
  createLiveSandbox,
  createOpenSandboxProvider,
} from "../../agent/lib/dark-factory/opensandbox-driver";
import {
  commitIdentityGaps,
  parseCommitIdentity,
} from "../../agent/lib/dark-factory/sandbox-identity";

/** One file is the fast signal; the runner itself runs the whole suite. */
const DEFAULT_COMMAND =
  "npx vitest run tests/dark-factory/opensandbox-driver.test.ts";
const WORKSPACE = "/workspace";
/** A throwaway repo for the disposable identity commit; nothing else in the sandbox is touched. */
const IDENTITY_PROBE_DIR = "/tmp/df-identity-853";

function flag(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(`--${name}`);
  return at !== -1 && argv[at + 1] ? argv[at + 1] : undefined;
}

type Provider = ReturnType<typeof createOpenSandboxProvider>;

/**
 * Make a disposable commit inside the sandbox and report any missing author/committer field.
 * Makes no network call and supplies NO identity of its own — it only observes what the image has.
 */
async function commitIdentityGapsInSandbox(
  provider: Provider,
): Promise<string[]> {
  if (!provider.runGit) {
    return ["no in-sandbox git capability (runGit); the vault capability is required"];
  }
  const init = await provider.runGit(["init", IDENTITY_PROBE_DIR]);
  if (init.exitCode !== 0) {
    return [`git init failed (exit ${init.exitCode}): ${init.output}`];
  }
  const commit = await provider.runGit([
    "-C",
    IDENTITY_PROBE_DIR,
    "commit",
    "--allow-empty",
    "-m",
    "df identity check",
  ]);
  if (commit.exitCode !== 0) {
    return [`disposable commit failed (exit ${commit.exitCode}): ${commit.output}`];
  }
  const log = await provider.runGit([
    "-C",
    IDENTITY_PROBE_DIR,
    "log",
    "-1",
    "--format=%an%x00%ae%x00%cn%x00%ce",
  ]);
  const parsed = parseCommitIdentity(log.output);
  if (!parsed) {
    return [`unparsable commit identity: ${JSON.stringify(log.output)}`];
  }
  console.log(
    `    author=${parsed.author.name} <${parsed.author.email}> ` +
      `committer=${parsed.committer.name} <${parsed.committer.email}>`,
  );
  return commitIdentityGaps(parsed);
}

async function main(): Promise<number> {
  const image = flag(process.argv, "image") ?? "df-sandbox-agent-eve:358";
  const command = flag(process.argv, "command") ?? DEFAULT_COMMAND;

  const provider = createOpenSandboxProvider(
    {
      DF_SANDBOX_IMAGE: image,
      DF_SANDBOX_TIMEOUT_SECONDS: "900",
      DF_SANDBOX_WORKSPACE: WORKSPACE,
      // #853: runGit exists only on the vault path; enabled here to reach in-sandbox git only.
      // No gitPushCredential is passed, so no push token is provisioned.
      DF_SANDBOX_VAULT_ENABLED: "1",
      DF_SANDBOX_EGRESS_GIT_HOST:
        process.env.DF_SANDBOX_EGRESS_GIT_HOST ?? "github.com",
    },
    { createSandbox: createLiveSandbox },
  );

  console.log(`image:   ${image}`);
  console.log(`command: ${command}`);
  const tools = provider.create(WORKSPACE);

  // try/finally, not a trailing call: a rejected command (the runTests allowlist refuses anything
  // that is not a test command) threw straight past a bare dispose() and left a Sandbox object
  // running in the cluster. Observed, not hypothetical.
  try {
    console.log("[1] is the project present in the image?");
    const manifest = await tools.listFiles("package.json");
    const lockfile = await tools.listFiles("package-lock.json");
    console.log(
      `    package.json: ${JSON.stringify(manifest)} | package-lock.json: ${JSON.stringify(lockfile)}`,
    );

    console.log("[2] running the loop's test step INSIDE the sandbox ...");
    const result = await tools.runTests(command);
    console.log(`    passed: ${result.passed}`);
    console.log(`    output tail:\n${result.output.slice(-1400)}`);

    console.log(
      result.passed
        ? "[2] PASS - the tests executed inside the sandbox"
        : "[2] FAIL - the tests did not run inside the sandbox",
    );

    console.log(
      "[3] exercising the image's Git commit identity (disposable, no network) ...",
    );
    const gaps = await commitIdentityGapsInSandbox(provider);
    console.log(
      gaps.length === 0
        ? "[3] PASS - author and committer identity present"
        : `[3] FAIL - missing commit identity: ${gaps.join(", ")}`,
    );

    const ok = result.passed && gaps.length === 0;
    console.log(ok ? "[4] PASS - image is runnable" : "[4] FAIL - see above");
    return ok ? 0 : 1;
  } finally {
    await provider.dispose?.();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(
      `VERIFY ERROR: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  });
