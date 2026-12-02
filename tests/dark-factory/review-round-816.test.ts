import { describe, expect, it, vi } from "vitest";
import {
  runReviewPass,
  runReviewRounds,
  type ReviewRoundDeps,
} from "../../agent/lib/dark-factory/review-round";
import type {
  ReviewRevision,
  ReviewWorkerResult,
} from "../../agent/lib/dark-factory/review-worker";

const rev = (n = 1): ReviewRevision => ({
  runId: "run-816",
  repo: "owner/project",
  pr: 42,
  baseSha: "a".repeat(40),
  headSha: String(n).repeat(40),
});
const clean = (role: ReviewWorkerResult["role"]): ReviewWorkerResult => ({
  role,
  revision: rev(),
  status: "complete",
  findings: [],
});
const blocking = (role: ReviewWorkerResult["role"]): ReviewWorkerResult => ({
  role,
  revision: rev(),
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
const broken = (role: ReviewWorkerResult["role"]): ReviewWorkerResult => ({
  role,
  revision: rev(),
  status: "incomplete",
  reason: "model-unavailable",
});

function deps(overrides: Partial<ReviewRoundDeps> = {}) {
  const posts: unknown[] = [];
  const d: ReviewRoundDeps = {
    roles: ["reviewer-security", "reviewer-code"],
    maxPasses: 2,
    openScope: vi.fn(async () => ({}) as never),
    runWorker: vi.fn(async ({ role }) => clean(role)),
    postReport: vi.fn(async (report) => {
      posts.push(report);
    }),
    repair: vi.fn(async () => ({ revision: rev(2) })),
    ...overrides,
  };
  return { d, posts };
}

describe("#816 review rounds", () => {
  it("runs every role on the same revision and posts one report before returning clean", async () => {
    const { d, posts } = deps();
    const report = await runReviewPass(d, { revision: rev(1), pass: 1 });
    expect(report.outcome).toBe("clean");
    expect(report.pass).toBe(1);
    expect(d.openScope).toHaveBeenCalledTimes(2);
    const seen = (d.runWorker as ReturnType<typeof vi.fn>).mock.calls.map(
      (c) => c[0].revision.headSha,
    );
    expect(new Set(seen)).toEqual(new Set([rev(1).headSha]));
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      outcome: "clean",
      pass: 1,
      headSha: rev(1).headSha,
    });
  });

  it("treats a blocking finding in pass one as repair-required with findings published", async () => {
    const { d, posts } = deps({
      runWorker: vi.fn(async ({ role }) =>
        role === "reviewer-security" ? blocking(role) : clean(role),
      ),
    });
    const report = await runReviewPass(d, { revision: rev(1), pass: 1 });
    expect(report.outcome).toBe("repair-required");
    expect(report.blocking).toHaveLength(1);
    expect(posts[0]).toMatchObject({ outcome: "repair-required" });
  });

  it("never reports a pass that failed to complete as clean", async () => {
    const { d, posts } = deps({
      runWorker: vi.fn(async ({ role }) =>
        role === "reviewer-code" ? broken(role) : clean(role),
      ),
    });
    const report = await runReviewPass(d, { revision: rev(1), pass: 1 });
    expect(report.outcome).toBe("manual-review");
    expect(report.results).toContainEqual(
      expect.objectContaining({ status: "incomplete" }),
    );
    expect(posts).toHaveLength(1);
  });

  it("flags the user after two unresolved passes without a third pass", async () => {
    const { d, posts } = deps({
      runWorker: vi.fn(async ({ role }) => blocking(role)),
    });
    const run = await runReviewRounds(d, { revision: rev(1) });
    expect(run.outcome).toBe("manual-review");
    expect(run.reports.map((r) => r.pass)).toEqual([1, 2]);
    expect(d.postReport).toHaveBeenCalledTimes(2);
    expect(run.reports[0]?.outcome).toBe("repair-required");
    expect(run.reports[1]?.outcome).toBe("manual-review");
    expect(posts).toHaveLength(2);
  });

  it("reaches ready only when the second pass is clean", async () => {
    let head = 1;
    const { d } = deps({
      runWorker: vi.fn(async ({ revision, role }) =>
        revision.headSha === rev(1).headSha ? blocking(role) : clean(role),
      ),
      repair: vi.fn(async () => {
        head += 1;
        return { revision: rev(head) };
      }),
    });
    const run = await runReviewRounds(d, { revision: rev(1) });
    expect(run.outcome).toBe("ready");
    expect(run.reports.map((r) => r.outcome)).toEqual([
      "repair-required",
      "clean",
    ]);
    expect(d.repair).toHaveBeenCalledTimes(1);
  });

  it("fails closed when a worker cannot be handed a read scope", async () => {
    const { d } = deps({ openScope: vi.fn(async () => null) });
    const report = await runReviewPass(d, { revision: rev(1), pass: 1 });
    expect(report.outcome).toBe("manual-review");
    expect(d.runWorker).not.toHaveBeenCalled();
  });
});
