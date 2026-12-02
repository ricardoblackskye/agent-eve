/**
 * #853 — a sandbox commit needs an author AND a committer identity.
 *
 * The HOST push path commits on the host, so it inherits the operator's git identity and has
 * always worked. The ISOLATED path (#803) commits INSIDE the sandbox, where nothing sets one:
 * `git commit` exits 128 ("Author identity unknown") only AFTER the whole coding loop has run,
 * wasting the run. The image must provision the identity, and the runner must refuse to start
 * coding without it.
 *
 * Identity is NOT authentication. This module never SETS an identity and never touches the push
 * credential — the egress sidecar still injects that. It only READS what the image already
 * carries, so a misconfigured image fails fast and loud instead of silently at the commit.
 */

export interface GitIdentity {
  name: string;
  email: string;
}

/**
 * The identity the supported project images must provision. A plain name + email, deliberately
 * NOT a credential, and not any real account's address.
 */
export const SANDBOX_GIT_IDENTITY: GitIdentity = {
  name: "Dark Factory",
  email: "dark-factory@users.noreply.github.com",
};

export type IdentityField = "user.name" | "user.email";

/** Which identity fields are absent or blank, from `git config --get` outputs. */
export function missingIdentityFields(
  name: string | null | undefined,
  email: string | null | undefined,
): IdentityField[] {
  const missing: IdentityField[] = [];
  if (!name || name.trim() === "") missing.push("user.name");
  if (!email || email.trim() === "") missing.push("user.email");
  return missing;
}

/**
 * Parse a `git log -1 --format=%an%x00%ae%x00%cn%x00%ce` output into author + committer.
 * NUL-separated so a name containing spaces (or an odd separator) cannot split a field.
 * Returns null when the output cannot yield four fields.
 */
export function parseCommitIdentity(
  output: string,
): { author: GitIdentity; committer: GitIdentity } | null {
  const parts = output.split("\u0000");
  if (parts.length < 4) return null;
  const [an, ae, cn, ce] = parts;
  return {
    author: { name: an.trim(), email: ae.trim() },
    committer: { name: cn.trim(), email: ce.trim() },
  };
}

/** Which author/committer fields are empty in a parsed commit identity. */
export function commitIdentityGaps(id: {
  author: GitIdentity;
  committer: GitIdentity;
}): string[] {
  const gaps: string[] = [];
  if (id.author.name === "") gaps.push("author name");
  if (id.author.email === "") gaps.push("author email");
  if (id.committer.name === "") gaps.push("committer name");
  if (id.committer.email === "") gaps.push("committer email");
  return gaps;
}

export interface SandboxIdentityCheckInput {
  runGit: (args: string[]) => Promise<{ exitCode: number; output: string }>;
  /** Absolute workspace root INSIDE the sandbox. */
  workspaceDir: string;
  /** For the operator-facing message (e.g. DF_SANDBOX_IMAGE). */
  image?: string;
}

export type SandboxIdentityCheckResult =
  | { ok: true; identity: GitIdentity }
  | { ok: false; missing: IdentityField[]; error: string };

/**
 * Read the identity the sandbox checkout will commit with.
 *
 * Never sets one (#853 AC3): a missing identity is a refusal naming the image and the missing
 * field, pointing at the setup/verification procedure — not something repaired at runtime.
 */
export async function checkSandboxCommitIdentity(
  input: SandboxIdentityCheckInput,
): Promise<SandboxIdentityCheckResult> {
  const read = async (key: IdentityField): Promise<string> => {
    const result = await input.runGit([
      "-C",
      input.workspaceDir,
      "config",
      "--get",
      key,
    ]);
    return result.exitCode === 0 ? result.output.trim() : "";
  };

  const name = await read("user.name");
  const email = await read("user.email");
  const missing = missingIdentityFields(name, email);

  if (missing.length > 0) {
    const image = input.image ?? "(the configured sandbox image)";
    return {
      ok: false,
      missing,
      error:
        `the sandbox image '${image}' has no Git commit identity: ${missing.join(" and ")} ` +
        `is not set for the sandbox user, so the Developer Agent's commit would fail with ` +
        `"Author identity unknown" (exit 128) after the whole coding loop had run. Provision ` +
        `the identity in the image and verify it — see scripts/sandbox-image/README.md ` +
        `("Commit identity") and issue #853.`,
    };
  }

  return { ok: true, identity: { name, email } };
}
