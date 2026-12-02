import { buildReviewScope } from "./review-scope";
import type { ReviewPassReport } from "./review-round";
import {
  createReviewStage,
  type ReviewStage,
  type ReviewStageDeps,
} from "./review-stage";
import type {
  ReviewReadScope,
  ReviewRevision,
  ReviewWorkerResult,
  ReviewWorkerRole,
} from "./review-worker";

/** The most changed files one pass will read. A review is a lens, not a full-repository audit. */
export const DEFAULT_REVIEW_MAX_FILES = 8;

export interface RunnerReviewDeps {
  readonly roles: readonly ReviewWorkerRole[];
  readonly maxPasses: number;
  readonly ttlMs: number;
  readonly now: number | (() => number);
  /** The pinned sandbox view for the revision under review. */
  readonly reader: Parameters<typeof buildReviewScope>[0]["reader"];
  readonly changedPaths: readonly string[];
  /** The revision's unified diff (base..head) - what the reviewers review. */
  readonly diff: string;
  /** Trusted run metadata for the review scope (the deterministic check outcome). Passed to the Tester. */
  readonly checkEvidence?: string;
  runWorker: (task: {
    role: ReviewWorkerRole;
    revision: ReviewRevision;
    scope: ReviewReadScope;
  }) => Promise<ReviewWorkerResult>;
  /** The runner creates (or recovers) the draft PR and reports the revision it actually pinned. */
  createDraft: ReviewStageDeps["ensureDraft"];
  repair: (
    report: ReviewPassReport,
  ) => Promise<{ revision: ReviewRevision } | null>;
  postComment: ReviewStageDeps["postComment"];
  listComments?: ReviewStageDeps["listComments"];
}

/**
 * Compose the concrete runner collaborators into a review stage. The scope is derived from the revision's changed
 * paths, so a worker reads the files this run touched and nothing else.
 */
export function createRunnerReview(deps: RunnerReviewDeps): ReviewStage {
  return createReviewStage({
    roles: deps.roles,
    maxPasses: deps.maxPasses,
    ensureDraft: deps.createDraft,
    openScope: async (revision, role) =>
      buildReviewScope({
        revision,
        reader: deps.reader,
        paths: deps.changedPaths,
        now: deps.now,
        ttlMs: deps.ttlMs,
        maxFiles: DEFAULT_REVIEW_MAX_FILES,
        diff: deps.diff,
        // The Tester is the only lens that asks whether the tests PASSED; give it the runner's evidence.
        evidence: role === "reviewer-tester" ? deps.checkEvidence : undefined,
      }),
    runWorker: deps.runWorker,
    repair: deps.repair,
    postComment: deps.postComment,
    ...(deps.listComments ? { listComments: deps.listComments } : {}),
  });
}
