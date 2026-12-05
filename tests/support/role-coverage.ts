/**
 * #847 - enumeration for the role-coverage guard.
 *
 * The guard's whole premise is that a role must be discoverable WITHOUT editing a list, so the reading
 * lives here rather than inside the test: a role that only exists in someone's memory is exactly what
 * went wrong (the repo's one declared role list had drifted two roles behind the tree).
 *
 * Same shape as `tests/support/tracing-coverage.ts`, which #855 added for the surface guard, so the two
 * guards read the tree the same way and a reader only learns one idiom.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface SourceFile {
  /** Repo-relative, forward slashes, so a message reads the same on Windows and in CI. */
  readonly path: string;
  readonly source: string;
}

/** The subagent roles DECLARED on disk: one per `agent/subagents/<name>/agent.ts`. */
export function subagentDeclarations(appRoot: string): SourceFile[] {
  const root = join(appRoot, "agent", "subagents");

  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ name: entry.name, file: join(root, entry.name, "agent.ts") }))
    .filter((candidate) => {
      try {
        readFileSync(candidate.file);
        return true;
      } catch {
        return false;
      }
    })
    .map((candidate) => ({
      path: `agent/subagents/${candidate.name}/agent.ts`,
      source: readFileSync(candidate.file, "utf8"),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** The role names a declaration's path carries. The directory IS the name, which is Eve's own rule. */
export function roleFromDeclarationPath(path: string): string | undefined {
  const match = /^agent\/subagents\/([^/]+)\/agent\.ts$/.exec(path.replace(/\\/g, "/"));
  return match?.[1];
}

/**
 * The role names the repo declares in a list, read out of a source file rather than imported, so the
 * guard can report a list that has drifted without depending on that file's module shape.
 */
export function declaredRoleNames(source: string, constant = "SUBAGENTS"): string[] {
  const match = new RegExp(`const\\s+${constant}\\s*=\\s*\\[([^\\]]*)\\]`).exec(source);
  if (match?.[1] === undefined) return [];

  return [...match[1].matchAll(/"([^"]+)"/g)].map((entry) => entry[1] as string).sort();
}

/** The two ways a declared list and the tree can disagree. Either one is a role nobody can enumerate. */
export function roleDeclarationGaps(
  declared: readonly string[],
  onDisk: readonly string[],
): { undeclared: string[]; stale: string[] } {
  const declaredSet = new Set(declared);
  const diskSet = new Set(onDisk);

  return {
    undeclared: onDisk.filter((role) => !declaredSet.has(role)).sort(),
    stale: declared.filter((role) => !diskSet.has(role)).sort(),
  };
}

/**
 * The AI SDK telemetry object, written out by hand. Reading it out of a source file is how the guard
 * notices a call site that went back to carrying a literal instead of consuming the seam.
 */
export function handWrittenRoleTelemetry(
  source: string,
): { call: string; role: string }[] {
  const calls = [...source.matchAll(/functionId\s*:\s*["'`]([^"'`]+)["'`]/g)];

  return calls.map((match) => ({
    call: `functionId: "${match[1]}"`,
    role: match[1] as string,
  }));
}
