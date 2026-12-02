import { describe, expect, it } from "vitest";
import { renderReviewPass } from "../../agent/lib/dark-factory/review-report";
import type { ReviewPassReport } from "../../agent/lib/dark-factory/review-round";
import type {
  ReviewRevision,
  ReviewWorkerResult,
} from "../../agent/lib/dark-factory/review-worker";

const rev: ReviewRevision = {
  runId: "run-816",
  repo: "owner/project",
  pr: 42,
  baseSha: "a".repeat(40),
  headSha: "b".repeat(40),
};
const clean: ReviewWorkerResult = {
  role: "reviewer-code",
  revision: rev,
  status: "complete",
  findings: [],
};
const withBlocking: ReviewWorkerResult = {
  role: "reviewer-security",
  revision: rev,
  status: "complete",
  findings: [
    {
      finding: "header forwarded unchecked",
      severity: "blocking",
      cause: "missing allowlist",
      owner: "Developer",
      location: "src/proxy.ts:20",
    },
    {
      finding: "naming nit",
      severity: "advisory",
      cause: "style",
      owner: "Developer",
      location: "src/proxy.ts:1",
    },
  ],
};
const broken: ReviewWorkerResult = {
  role: "reviewer-code",
  revision: rev,
  status: "incomplete",
  reason: "model-unavailable",
};

function report(over: Partial<ReviewPassReport>): ReviewPassReport {
  return {
    runId: rev.runId,
    repo: rev.repo,
    pr: rev.pr,
    pass: 1,
    headSha: rev.headSha,
    outcome: "clean",
    reason: "clean",
    results: [],
    blocking: [],
    advisory: [],
    contradictions: [],
    ...over,
  };
}

describe("#816 review pass renderer", () => {
  it("states a clean pass and the reviewed revision, and says it is not a merge", () => {
    const out = renderReviewPass(
      report({ results: [clean], blocking: [], advisory: [] }),
    );
    expect(out).toContain(rev.headSha.slice(0, 12));
    expect(out).toMatch(/pass 1/i);
    expect(out).toMatch(/no (blocking )?findings/i);
    expect(out).toMatch(/does not merge/i);
  });

  it("lists each finding with severity, location, cause and owner", () => {
    const out = renderReviewPass(
      report({
        outcome: "repair-required",
        reason: "blocking-findings",
        results: [withBlocking, clean],
        blocking: [withBlocking.findings[0]!],
        advisory: [withBlocking.findings[1]!],
      }),
    );
    expect(out).toContain("src/proxy.ts:20");
    expect(out).toContain("missing allowlist");
    expect(out).toContain("blocking");
    expect(out).toContain("advisory");
  });

  it("flags manual review and names the role that could not complete", () => {
    const out = renderReviewPass(
      report({
        outcome: "manual-review",
        reason: "incomplete-review",
        results: [clean, broken],
      }),
    );
    expect(out).toMatch(/manual review/i);
    expect(out).toContain("reviewer-code");
    expect(out).toMatch(/not (a )?clean|incomplete/i);
  });

  it("attributes each role's findings to a named reviewer (#816)", () => {
    const out = renderReviewPass(
      report({
        outcome: "repair-required",
        reason: "blocking-findings",
        results: [withBlocking, clean],
        blocking: [withBlocking.findings[0]!],
        advisory: [withBlocking.findings[1]!],
      }),
    );
    expect(out).toContain("**Security Reviewer**");
    expect(out).toContain("**Code Reviewer**");
    // The blocking finding sits under the Security Reviewer heading, not an anonymous list.
    const securityAt = out.indexOf("**Security Reviewer**");
    expect(out.indexOf("src/proxy.ts:20")).toBeGreaterThan(securityAt);
  });

  it("names the Tester reviewer when it reports (#816)", () => {
    const tester: ReviewWorkerResult = {
      role: "reviewer-tester",
      revision: rev,
      status: "complete",
      findings: [
        {
          finding: "behaviour change with no test behind it",
          severity: "blocking",
          cause: "no test added",
          owner: "Developer",
          location: "src/App.jsx",
        },
      ],
    };
    const out = renderReviewPass(
      report({
        outcome: "repair-required",
        reason: "blocking-findings",
        results: [tester],
        blocking: tester.findings,
      }),
    );
    expect(out).toContain("**Tester**");
    expect(out).toContain("no test added");
  });
});
