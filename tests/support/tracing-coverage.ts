/**
 * #847 - the tracing-coverage invariant, expressed as data rather than as a convention.
 *
 * Why this is textual rather than runtime. Tracing coverage is a property of (process, declaration, key): the
 * destination is declared ONCE, and every Eve surface a process serves inherits it. What can therefore break
 * silently is a SURFACE that declares its own destination, or disables the declared one - a chat route, a dispatch
 * entry, an eval, a script - because that rows against the single declaration without failing anything.
 *
 * The checker is pure: it is handed `{ path, source }` pairs and returns the offending CALL SITES. The enumeration
 * that feeds it is separate, so the control cases in the test can hand it a deliberately bad file without touching
 * the tree.
 *
 * The vocabulary is deliberately CALL-site shaped and excludes bare imports: `import { otelIntegration }` in a
 * surface is harmless (it is how a legitimate destination file starts), while `otelIntegration(` and
 * `disableInstrumentation()` in a surface are the two ways the single declaration gets bypassed or switched off.
 */

/** Where a destination may legitimately be declared. A surface outside these roots may not. */
export const INSTRUMENTATION_SITES: readonly string[] = [
  "agent/instrumentation/",
  "agent/lib/instrumentation/",
];

/** Trees whose files are SURFACES: they may consume the declaration, never make or unmake it. */
export const SURFACE_ROOTS: readonly string[] = [
  "agent/",
  "app/",
  "evals/",
  "scripts/",
];

/** The call shapes that constitute declaring or disabling a destination. */
export const DECLARATION_CALLS: readonly string[] = [
  "otelIntegration(",
  "disableInstrumentation(",
  "LangSmithTelemetry(",
  "registerTelemetry(",
  "new LangSmithOTLPTraceExporter",
];

export interface SourceFile {
  readonly path: string;
  readonly source: string;
}

export interface DeclarationViolation {
  readonly path: string;
  readonly line: number;
  readonly call: string;
}

/**
 * Whether a path is a surface (subject to the invariant) as opposed to an instrumentation site.
 *
 * `/` is normalised to `/` on Windows paths first, because the repo is developed on both and a guard that only
 * works on one of them is a guard that fails open on the other.
 */
export function isSurfacePath(path: string): boolean {
  const normalised = path.replace(/\\/g, "/");
  if (INSTRUMENTATION_SITES.some((site) => normalised.includes(site))) return false;
  return SURFACE_ROOTS.some((root) => normalised.startsWith(root) || normalised.includes("/" + root));
}

/** Every call in `files` that declares or disables a destination, in a surface. Empty means the invariant holds. */
export function findTelemetryDeclarations(_files: readonly SourceFile[]): DeclarationViolation[] {
  throw new Error("not implemented");
}

/** The surface files to check, read from disk so a surface added later is included without editing a list. */
export function surfaceFiles(_root: string): SourceFile[] {
  throw new Error("not implemented");
}
