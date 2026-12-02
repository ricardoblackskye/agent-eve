import { describe, expect, it, vi } from "vitest";
import { buildReviewScope } from "../../agent/lib/dark-factory/review-scope";
import type { ReviewRevision } from "../../agent/lib/dark-factory/review-worker";

const revision: ReviewRevision = {
  runId: "run-816",
  repo: "owner/project",
  pr: 42,
  baseSha: "a".repeat(40),
  headSha: "b".repeat(40),
};
const reader = { readFile: vi.fn(async () => "content") } as never;
const base = {
  revision,
  reader,
  now: () => 1_000,
  ttlMs: 60_000,
  maxFiles: 8,
  diff: "diff --git a/a.ts b/a.ts\n+changed",
};

describe("#816 review scope", () => {
  it("keeps only viewable source paths, dropping credential and dependency paths", () => {
    const scope = buildReviewScope({
      ...base,
      paths: [
        "src/chat.tsx",
        ".env.local",
        ".git-credentials",
        "node_modules/pkg/index.js",
        ".git/config",
        "app/page.tsx",
      ],
    });
    expect(scope?.paths).toEqual(["src/chat.tsx", "app/page.tsx"]);
    expect(scope?.expiresAt).toBe(61_000);
    expect(scope?.revision).toEqual(revision);
  });

  it("dedupes, caps the count, and refuses absolute or traversal paths", () => {
    const scope = buildReviewScope({
      ...base,
      paths: [
        "a.ts",
        "a.ts",
        "../x.ts",
        "/abs.ts",
        "C:/win.ts",
        "b.ts",
        "c.ts",
      ],
      maxFiles: 2,
    });
    expect(scope?.paths).toEqual(["a.ts", "b.ts"]);
  });

  it("returns null when nothing is reviewable or the revision is unpinned or the ttl is not positive", () => {
    expect(
      buildReviewScope({ ...base, paths: [".env", "node_modules/a"] }),
    ).toBeNull();
    expect(buildReviewScope({ ...base, paths: ["a.ts"], ttlMs: 0 })).toBeNull();
    expect(
      buildReviewScope({
        ...base,
        revision: { ...revision, headSha: "nope" },
        paths: ["a.ts"],
      }),
    ).toBeNull();
    // #816: without a diff there is nothing to review, so the scope is refused outright.
    expect(
      buildReviewScope({ ...base, diff: undefined as never, paths: ["a.ts"] }),
    ).toBeNull();
  });
});
