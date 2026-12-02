import {
  runReviewPhase,
  type ReviewPhaseDeps,
  type ReviewPhaseResult,
} from "./review-phase";
import type { ReviewRevision } from "./review-worker";

export interface ReviewStageDeps extends ReviewPhaseDeps {
  /** Reads existing issue comments so a resumed run does not duplicate a pass. Absent means "cannot check". */
  listComments?: (input: {
    repo: string;
    issue: number;
  }) => Promise<readonly string[]>;
}

export interface ReviewStage {
  run(input: {
    revision: ReviewRevision;
    issue: number;
  }): Promise<ReviewPhaseResult>;
}

const PASS_NUMBER = /- pass (\d+)/u;

/**
 * Wrap the review phase so each pass is posted at most once per revision. The rendered report embeds the revision and
 * the pass number, so the same comment is recognized on a resume; without this a retry would duplicate a second copy of
 * a verdict that already happened.
 */
export function createReviewStage(deps: ReviewStageDeps): ReviewStage {
  return {
    async run({ revision, issue }) {
      const head12 = revision.headSha.slice(0, 12);
      const existing = deps.listComments
        ? [...(await deps.listComments({ repo: revision.repo, issue }))]
        : [];
      const alreadyPosted = (body: string): boolean => {
        const match = PASS_NUMBER.exec(body);
        if (match === null) return false;
        return existing.some(
          (b) => b.includes(`pass ${match[1]}`) && b.includes(head12),
        );
      };
      return runReviewPhase(
        {
          roles: deps.roles,
          maxPasses: deps.maxPasses,
          ensureDraft: deps.ensureDraft,
          openScope: deps.openScope,
          runWorker: deps.runWorker,
          repair: deps.repair,
          postComment: async (comment) => {
            if (alreadyPosted(comment.body)) return;
            await deps.postComment(comment);
            existing.push(comment.body);
          },
        },
        { revision, issue },
      );
    },
  };
}
