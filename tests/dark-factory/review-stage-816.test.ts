import { describe, expect, it, vi } from "vitest";
import {
  createReviewStage,
  type ReviewStageDeps,
} from "../../agent/lib/dark-factory/review-stage";
import type {
  ReviewRevision,
  ReviewWorkerResult,
} from "../../agent/lib/dark-factory/review-worker";

const revision: ReviewRevision = {
  runId: "run-816",
  repo: "owner/project",
  pr: 42,
  baseSha: "a".repeat(40),
  headSha: "b".repeat(40),
};
const clean = (role: ReviewWorkerResult["role"]): ReviewWorkerResult => ({
  role,
  revision,
  status: "complete",
  findings: [],
});

function deps(over: Partial<ReviewStageDeps> = {}) {
  const posted: string[] = [];
  const existing: string[] = [];
  const d: ReviewStageDeps = {
    roles: ["reviewer-security", "reviewer-code"],
    maxPasses: 2,
    ensureDraft: vi.fn(async () => ({
      ok: true as const,
      pr: 42,
      headSha: revision.headSha,
    })),
    openScope: vi.fn(async () => ({}) as never),
    runWorker: vi.fn(async ({ role }) => clean(role)),
    repair: vi.fn(async () => null),
    postComment: vi.fn(async (c) => {
      posted.push(c.body);
      existing.push(c.body);
    }),
    listComments: vi.fn(async () => [...existing]),
    ...over,
  };
  return { d, posted, existing };
}

describe("#816 review stage", () => {
  it("posts each pass once and reports ready on a clean pass", async () => {
    const { d, posted } = deps();
    const result = await createReviewStage(d).run({ revision, issue: 816 });
    expect(result.outcome).toBe("ready");
    expect(posted).toHaveLength(1);
    expect(posted[0]).toContain(revision.headSha.slice(0, 12));
  });

  it("does not duplicate a pass that is already on the issue (resume idempotency)", async () => {
    const first = deps();
    await createReviewStage(first.d).run({ revision, issue: 816 });
    // A resume sees the earlier comment already present and posts nothing new for the same revision+pass.
    const resumed = deps({
      listComments: vi.fn(async () => [...first.posted]),
    });
    const result = await createReviewStage(resumed.d).run({
      revision,
      issue: 816,
    });
    expect(result.outcome).toBe("ready");
    expect(resumed.posted).toHaveLength(0);
  });
});
