import type {
  ReviewReadScope,
  ReviewRevision,
  ReviewWorkerResult,
  ReviewWorkerRole,
  WorkerFinding,
} from "./review-worker";
import { reconcileFindings } from "./finding-reconciliation";

export type ReviewPassOutcome = "clean" | "repair-required" | "manual-review";
export type ReviewPassReason =
  | "clean"
  | "blocking-findings"
  | "incomplete-review"
  | "pass-limit";

/** One pass over a frozen revision: every declared role reports, then the runner publishes. */
export interface ReviewPassReport {
  readonly runId: string;
  readonly repo: string;
  readonly pr: number;
  readonly pass: number;
  readonly headSha: string;
  readonly outcome: ReviewPassOutcome;
  readonly reason: ReviewPassReason;
  readonly results: readonly ReviewWorkerResult[];
  readonly blocking: readonly WorkerFinding[];
  readonly advisory: readonly WorkerFinding[];
  /** #863: contradictions and evidence-refutations that changed a finding's severity, named rather than hidden. */
  readonly contradictions: readonly string[];
}

export interface ReviewRoundDeps {
  readonly roles: readonly ReviewWorkerRole[];
  /** The loop is bounded: pass N+1 only runs when a pass below the limit leaves blocking findings. */
  readonly maxPasses: number;
  openScope: (
    revision: ReviewRevision,
    role: ReviewWorkerRole,
  ) => Promise<ReviewReadScope | null>;
  runWorker: (task: {
    role: ReviewWorkerRole;
    revision: ReviewRevision;
    scope: ReviewReadScope;
  }) => Promise<ReviewWorkerResult>;
  /** The runner's only publication point; awaited before the pass returns so a report is never skipped. */
  postReport: (report: ReviewPassReport) => Promise<void>;
  /** Only the Developer changes anything. `null` means no new revision was produced. */
  repair: (
    report: ReviewPassReport,
  ) => Promise<{ revision: ReviewRevision } | null>;
}

export interface ReviewRoundsResult {
  readonly outcome: "ready" | "manual-review";
  readonly reports: readonly ReviewPassReport[];
}

function summarize(
  role: ReviewWorkerRole,
  revision: ReviewRevision,
): ReviewWorkerResult {
  return { role, revision, status: "incomplete", reason: "invalid-scope" };
}

/**
 * Run one review pass. Every role inspects the SAME revision; a role that cannot be handed a read scope
 * reports incomplete rather than silently passing, and an incomplete result is never a clean pass.
 */
export async function runReviewPass(
  deps: ReviewRoundDeps,
  input: { revision: ReviewRevision; pass: number },
): Promise<ReviewPassReport> {
  const { revision, pass } = input;
  const scopeOrNull = await Promise.all(
    deps.roles.map((role) => deps.openScope(revision, role)),
  );
  const results = await Promise.all(
    deps.roles.map(async (role, index) => {
      const scope = scopeOrNull[index];
      if (scope === null || scope === undefined)
        return summarize(role, revision);
      return deps.runWorker({ role, revision, scope });
    }),
  );
  // #863: reconcile before anything gates - a self-contradicting pass must not fail the change. The revision's
  // diff is the evidence the workers reviewed, so a LONE false absence claim can be refuted against it too.
  const sharedDiff =
    scopeOrNull.find((scope): scope is ReviewReadScope => scope != null)?.diff ?? "";
  const { blocking, advisory, contradictions } = reconcileFindings(
    results,
    sharedDiff,
  );
  const anyIncomplete = results.some((r) => r.status !== "complete");
  const { outcome, reason } = anyIncomplete
    ? {
        outcome: "manual-review" as const,
        reason: "incomplete-review" as const,
      }
    : blocking.length > 0 && pass < deps.maxPasses
      ? {
          outcome: "repair-required" as const,
          reason: "blocking-findings" as const,
        }
      : blocking.length > 0
        ? { outcome: "manual-review" as const, reason: "pass-limit" as const }
        : { outcome: "clean" as const, reason: "clean" as const };
  const report: ReviewPassReport = {
    runId: revision.runId,
    repo: revision.repo,
    pr: revision.pr,
    pass,
    headSha: revision.headSha,
    outcome,
    reason,
    results,
    blocking,
    advisory,
    contradictions,
  };
  await deps.postReport(report);
  return report;
}

/**
 * Drive at most `maxPasses` review passes. A clean first pass does not call the Developer; a repaired
 * revision is re-reviewed once; anything still open at the limit parks for the human and never loops again.
 */
export async function runReviewRounds(
  deps: ReviewRoundDeps,
  input: { revision: ReviewRevision },
): Promise<ReviewRoundsResult> {
  const first = await runReviewPass(deps, {
    revision: input.revision,
    pass: 1,
  });
  if (first.outcome === "clean") return { outcome: "ready", reports: [first] };
  if (first.outcome === "manual-review")
    return { outcome: "manual-review", reports: [first] };
  const repaired = await deps.repair(first);
  if (repaired === null || first.pass >= deps.maxPasses)
    return { outcome: "manual-review", reports: [first] };
  const second = await runReviewPass(deps, {
    revision: repaired.revision,
    pass: first.pass + 1,
  });
  const reports = [first, second];
  return {
    outcome: second.outcome === "clean" ? "ready" : "manual-review",
    reports,
  };
}
