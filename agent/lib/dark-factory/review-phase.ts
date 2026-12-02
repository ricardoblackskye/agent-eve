import {
  runReviewRounds,
  type ReviewPassReport,
  type ReviewRoundDeps,
} from "./review-round";
import { renderReviewPass } from "./review-report";
import type { ReviewRevision } from "./review-worker";

/** The runner creates (or recovers) exactly one draft PR and reports the revision it actually pinned. */
export type EnsureDraft = (
  revision: ReviewRevision,
) => Promise<
  { ok: true; pr: number; headSha: string } | { ok: false; reason: string }
>;

export interface ReviewPhaseDeps {
  readonly roles: ReviewRoundDeps["roles"];
  readonly maxPasses: number;
  ensureDraft: EnsureDraft;
  openScope: ReviewRoundDeps["openScope"];
  runWorker: ReviewRoundDeps["runWorker"];
  repair: ReviewRoundDeps["repair"];
  /** The existing issue writer. The phase only renders; the writer owns the GitHub call. */
  postComment: (input: {
    repo: string;
    issue: number;
    body: string;
  }) => Promise<void>;
}

export interface ReviewPhaseResult {
  readonly outcome: "ready" | "manual-review";
  readonly reason?: "draft-unavailable";
  readonly pr?: number;
  readonly reports: readonly ReviewPassReport[];
}

/**
 * The runner's entry point for review. It first pins a draft PR to the exact revision under review and refuses to
 * start otherwise - reviewing an unpinned or moved head would attach verdicts to code that no longer exists. It
 * then delegates to the bounded two-pass loop and renders every pass through the issue writer.
 */
export async function runReviewPhase(
  deps: ReviewPhaseDeps,
  input: { revision: ReviewRevision; issue: number },
): Promise<ReviewPhaseResult> {
  const { revision, issue } = input;
  const draft = await deps.ensureDraft(revision);
  if (
    !draft.ok ||
    draft.pr !== revision.pr ||
    draft.headSha !== revision.headSha
  ) {
    return {
      outcome: "manual-review",
      reason: "draft-unavailable",
      reports: [],
    };
  }
  const rounds = await runReviewRounds(
    {
      roles: deps.roles,
      maxPasses: deps.maxPasses,
      openScope: deps.openScope,
      runWorker: deps.runWorker,
      repair: deps.repair,
      postReport: (report) =>
        deps.postComment({
          repo: revision.repo,
          issue,
          body: renderReviewPass(report),
        }),
    },
    { revision },
  );
  return { outcome: rounds.outcome, pr: draft.pr, reports: rounds.reports };
}
