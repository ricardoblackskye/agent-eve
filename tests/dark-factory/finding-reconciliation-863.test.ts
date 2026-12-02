import { describe, expect, it } from "vitest";
import { reconcileFindings } from "../../agent/lib/dark-factory/finding-reconciliation";
import { renderReviewPass } from "../../agent/lib/dark-factory/review-report";
import type { ReviewPassReport } from "../../agent/lib/dark-factory/review-round";
import type {
  ReviewRevision,
  ReviewWorkerResult,
  WorkerFinding,
} from "../../agent/lib/dark-factory/review-worker";

// #863: a pass must not fail a correct change on a self-contradicting review. The observed case is a
// blocking "does not include X" beside an advisory "includes X" at the same location (the footer pilot).

const rev: ReviewRevision = {
  runId: "run-863",
  repo: "owner/project",
  pr: 300,
  baseSha: "a".repeat(40),
  headSha: "b".repeat(40),
};

function finding(over: Partial<WorkerFinding>): WorkerFinding {
  return {
    finding: "a finding",
    severity: "advisory",
    cause: "a cause",
    owner: "Developer",
    location: "src/App.jsx",
    ...over,
  };
}

function complete(role: ReviewWorkerResult["role"], findings: WorkerFinding[]): ReviewWorkerResult {
  return { role, revision: rev, status: "complete", findings };
}

describe("#863 finding reconciliation", () => {
  it("downgrades a blocking finding contradicted by an advisory at the same location", () => {
    const result = reconcileFindings([
      complete("reviewer-code", [
        finding({
          severity: "blocking",
          finding: "The footer does not include the Dark Factory attribution line.",
          cause: "the attribution line is missing from the footer.",
          location: "src/App.jsx",
        }),
        finding({
          severity: "advisory",
          finding: "The footer includes the Dark Factory attribution line.",
          cause: "the line is present and italic.",
          location: "src/App.jsx",
        }),
      ]),
    ]);
    expect(result.blocking).toHaveLength(0);
    expect(result.advisory).toHaveLength(2);
    expect(result.contradictions).toHaveLength(1);
    expect(result.contradictions[0]).toContain("app.jsx");
  });

  it("keeps a genuine blocking finding beside an unrelated advisory at the same location", () => {
    const result = reconcileFindings([
      complete("reviewer-security", [
        finding({
          severity: "blocking",
          finding: "Untrusted input reaches a shell command.",
          cause: "no allowlist on the exec sink.",
          location: "src/proxy.ts",
        }),
        finding({
          severity: "advisory",
          finding: "The helper name is misleading.",
          cause: "style",
          location: "src/proxy.ts",
        }),
      ]),
    ]);
    expect(result.blocking).toHaveLength(1);
    expect(result.advisory).toHaveLength(1);
    expect(result.contradictions).toHaveLength(0);
  });

  it("keeps a blocking finding whose contradiction is at a different location", () => {
    const result = reconcileFindings([
      complete("reviewer-code", [
        finding({ severity: "blocking", finding: "The footer lacks the line.", location: "src/App.jsx" }),
        finding({ severity: "advisory", finding: "The footer includes the line.", location: "src/other.tsx" }),
      ]),
    ]);
    expect(result.blocking).toHaveLength(1);
    expect(result.contradictions).toHaveLength(0);
  });

  it("ignores findings from an incomplete result", () => {
    const result = reconcileFindings([
      complete("reviewer-code", [
        finding({ severity: "blocking", finding: "The footer lacks the line.", location: "src/App.jsx" }),
      ]),
      { role: "reviewer-security", revision: rev, status: "incomplete", reason: "model-unavailable" },
    ]);
    expect(result.blocking).toHaveLength(1);
  });

  it("does not downgrade two blockings at the same location", () => {
    const result = reconcileFindings([
      complete("reviewer-code", [
        finding({ severity: "blocking", finding: "The footer lacks the line.", location: "src/App.jsx" }),
        finding({ severity: "blocking", finding: "The footer omits the line.", location: "src/App.jsx" }),
      ]),
    ]);
    expect(result.blocking).toHaveLength(2);
    expect(result.contradictions).toHaveLength(0);
  });
});

describe("#863 report renders reconciled contradictions", () => {
  it("surfaces the contradiction instead of a blocking failure", () => {
    const reconciled = reconcileFindings([
      complete("reviewer-code", [
        finding({
          severity: "blocking",
          finding: "The footer does not include the attribution line.",
          location: "src/App.jsx",
        }),
        finding({
          severity: "advisory",
          finding: "The footer includes the attribution line.",
          location: "src/App.jsx",
        }),
      ]),
    ]);
    const report: ReviewPassReport = {
      runId: rev.runId,
      repo: rev.repo,
      pr: rev.pr,
      pass: 1,
      headSha: rev.headSha,
      outcome: "clean",
      reason: "clean",
      results: [
        complete("reviewer-code", [
          finding({
            severity: "blocking",
            finding: "The footer does not include the attribution line.",
            location: "src/App.jsx",
          }),
          finding({
            severity: "advisory",
            finding: "The footer includes the attribution line.",
            location: "src/App.jsx",
          }),
        ]),
      ],
      blocking: reconciled.blocking,
      advisory: reconciled.advisory,
      contradictions: reconciled.contradictions,
    };
    const out = renderReviewPass(report);
    expect(out).toContain("Contradictions reconciled");
    expect(out).toMatch(/no blocking findings/i);
    expect(out).toContain("app.jsx");
  });
});
