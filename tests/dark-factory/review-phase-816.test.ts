import { describe, expect, it, vi } from "vitest";
import {
  runReviewPhase,
  type ReviewPhaseDeps,
} from "../../agent/lib/dark-factory/review-phase";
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
const blocking = (role: ReviewWorkerResult["role"]): ReviewWorkerResult => ({
  role,
  revision,
  status: "complete",
  findings: [
    {
      finding: "open redirect",
      severity: "blocking",
      cause: "unchecked next",
      owner: "Developer",
      location: "src/auth.ts:10",
    },
  ],
});

function deps(over: Partial<ReviewPhaseDeps> = {}) {
  const comments: { repo: string; issue: number; body: string }[] = [];
  const d: ReviewPhaseDeps = {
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
      comments.push(c);
    }),
    ...over,
  };
  return { d, comments };
}

describe("#816 review phase", () => {
  it("posts each rendered pass to the source issue and reports ready on a clean pass", async () => {
    const { d, comments } = deps();
    const result = await runReviewPhase(d, { revision, issue: 816 });
    expect(result.outcome).toBe("ready");
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ repo: "owner/project", issue: 816 });
    expect(comments[0]?.body).toContain(revision.headSha.slice(0, 12));
    expect(comments[0]?.body).toMatch(/does not merge/i);
  });

  it("refuses to review when no draft can be pinned, without running a worker", async () => {
    const { d, comments } = deps({
      ensureDraft: vi.fn(async () => ({
        ok: false as const,
        reason: "head-moved",
      })),
    });
    const result = await runReviewPhase(d, { revision, issue: 816 });
    expect(result.outcome).toBe("manual-review");
    expect(d.runWorker).not.toHaveBeenCalled();
    expect(comments).toHaveLength(0);
    expect(result.reason).toBe("draft-unavailable");
  });

  it("escalates and posts both passes when findings persist to the limit", async () => {
    const { d, comments } = deps({
      runWorker: vi.fn(async ({ role }) => blocking(role)),
      repair: vi.fn(async () => ({
        revision: { ...revision, headSha: "c".repeat(40) },
      })),
    });
    const result = await runReviewPhase(d, { revision, issue: 816 });
    expect(result.outcome).toBe("manual-review");
    expect(comments).toHaveLength(2);
    expect(comments[1]?.body).toMatch(/manual review/i);
  });
});
