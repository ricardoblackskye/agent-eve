import { describe, expect, it, vi } from "vitest";
import { createRunnerReview } from "../../agent/lib/dark-factory/review-runner";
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

function deps(over: Record<string, unknown> = {}) {
  const comments: string[] = [];
  const readFile = vi.fn(async () => "export const x = 1;");
  const d = {
    roles: ["reviewer-security", "reviewer-code"] as const,
    maxPasses: 2,
    ttlMs: 60_000,
    now: () => 1_000,
    reader: { readFile } as never,
    changedPaths: ["src/page.tsx", ".env"],
    diff: "diff --git a/src/page.tsx b/src/page.tsx\n+changed",
    runWorker: vi.fn(
      async ({
        role,
      }: {
        role: ReviewWorkerResult["role"];
      }): Promise<ReviewWorkerResult> => ({
        role,
        revision,
        status: "complete",
        findings: [],
      }),
    ),
    createDraft: vi.fn(async () => ({
      ok: true as const,
      pr: 42,
      headSha: revision.headSha,
    })),
    repair: vi.fn(async () => null),
    postComment: vi.fn(async (c: { body: string }) => {
      comments.push(c.body);
    }),
    listComments: vi.fn(async () => [] as string[]),
    ...over,
  };
  return { d, comments, readFile };
}

describe("#816 runner review wiring", () => {
  it("creates the draft, scopes the read to viewable changed paths, and posts a clean pass to the issue", async () => {
    const { d, comments } = deps();
    const result = await createRunnerReview(d as never).run({
      revision,
      issue: 816,
    });
    expect(result.outcome).toBe("ready");
    expect(d.createDraft).toHaveBeenCalledOnce();
    const scopes = (d.runWorker as ReturnType<typeof vi.fn>).mock.calls.map(
      (c) => c[0].scope.paths,
    );
    expect(scopes[0]).toEqual(["src/page.tsx"]);
    // #816: the worker is handed the revision's DIFF, not the file contents.
    const diffs = (d.runWorker as ReturnType<typeof vi.fn>).mock.calls.map(
      (c) => c[0].scope.diff,
    );
    expect(diffs[0]).toContain("+changed");
    expect(comments).toHaveLength(1);
  });

  it("refuses to run when the draft cannot be pinned", async () => {
    const { d } = deps({
      createDraft: vi.fn(async () => ({
        ok: false as const,
        reason: "already exists",
      })),
    });
    const result = await createRunnerReview(d as never).run({
      revision,
      issue: 816,
    });
    expect(result.outcome).toBe("manual-review");
    expect(d.runWorker).not.toHaveBeenCalled();
  });
});
