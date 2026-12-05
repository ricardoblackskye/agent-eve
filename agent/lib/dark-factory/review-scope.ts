import { isViewablePath, type WorkspaceReader } from "./sandbox-view";
import type { ReviewReadScope, ReviewRevision } from "./review-worker";

export interface BuildReviewScopeInput {
  readonly revision: ReviewRevision;
  readonly reader: Pick<WorkspaceReader["files"], "readFile">;
  readonly paths: readonly string[];
  readonly now?: number | (() => number);
  readonly ttlMs: number;
  readonly maxFiles: number;
  /** The revision's unified diff (base..head) - the review input. See ReviewReadScope. */
  readonly diff: string;
  /** Trusted run metadata for the workers (e.g. the deterministic check outcome). See ReviewReadScope. */
  readonly evidence?: string;
}

const sha = /^[a-f0-9]{40}$/u;
const repoName = /^[a-z\d_.-]+\/[a-z\d_.-]+$/iu;

/** A review path is workspace-relative source: never absolute, never a drive letter, never escaping or credential-bearing. */
function safeReviewPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").trim();
  if (normalized.length === 0 || normalized.length > 512) return false;
  if (
    normalized.startsWith("/") ||
    /^[a-z]:/iu.test(normalized) ||
    normalized.includes(":")
  )
    return false;
  const segments = normalized.split("/");
  if (
    segments.some(
      (s) => s.length === 0 || s !== s.trim() || s === "." || s === "..",
    )
  )
    return false;
  return isViewablePath(normalized);
}

/**
 * Bind a read scope to one pinned revision over an already-open workspace reader. The scope is a value the runner
 * issues, not the model: it decides which viewable paths of the revision the workers may read, and when the scope
 * expires. Returns null rather than an empty scope, so a caller cannot mistake "nothing reviewable" for a pass.
 */
export function buildReviewScope(
  input: BuildReviewScopeInput,
): ReviewReadScope | null {
  const { revision, reader, paths, ttlMs, maxFiles } = input;
  if (
    !Number.isFinite(ttlMs) ||
    ttlMs <= 0 ||
    !Number.isFinite(maxFiles) ||
    maxFiles <= 0 ||
    typeof input.diff !== "string"
  )
    return null;
  if (
    !sha.test(revision.baseSha) ||
    !sha.test(revision.headSha) ||
    !repoName.test(revision.repo) ||
    !Number.isSafeInteger(revision.pr) ||
    revision.pr <= 0 ||
    revision.runId.trim().length === 0
  ) {
    return null;
  }
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const path of paths) {
    if (kept.length >= maxFiles) break;
    if (!safeReviewPath(path) || seen.has(path)) continue;
    seen.add(path);
    kept.push(path);
  }
  if (kept.length === 0) return null;
  const now =
    typeof input.now === "function" ? input.now() : (input.now ?? Date.now());
  return {
    revision,
    expiresAt: now + ttlMs,
    paths: kept,
    reader: { readFile: reader.readFile },
    diff: input.diff,
    ...(input.evidence ? { evidence: input.evidence } : {}),
  };
}
