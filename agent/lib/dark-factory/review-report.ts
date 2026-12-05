import type { ReviewPassReport } from "./review-round";
import type {
  ReviewWorkerResult,
  ReviewWorkerRole,
  WorkerFinding,
} from "./review-worker";

const OUTCOME_LINE: Record<ReviewPassReport["outcome"], string> = {
  clean: "**Outcome: clean** - no blocking findings outstanding.",
  "repair-required":
    "**Outcome: repair required** - the Developer must address the blocking findings below, then the revision is re-reviewed.",
  "manual-review": "**Outcome: manual review**",
};

/**
 * The human name for each reviewer role (#816). A finding is worth nothing if the reader cannot tell which
 * lens produced it - the Security Guard's silence and the Code Reviewer's finding are different claims - so
 * every finding is published under its author's name rather than in one anonymous list.
 */
const REVIEWER_NAME: Record<ReviewWorkerRole, string> = {
  "reviewer-security": "Security Reviewer",
  "reviewer-code": "Code Reviewer",
  "reviewer-tester": "Tester",
};

function reviewerName(role: ReviewWorkerRole): string {
  return REVIEWER_NAME[role] ?? role;
}

function findingLine(finding: WorkerFinding): string {
  // The finding text is already credential-redacted by the worker; the renderer only lays it out.
  return `- \`${finding.severity}\` ${finding.location} - ${finding.finding} (cause: ${finding.cause}; owner: ${finding.owner})`;
}

/** One role's heading, its status, and its findings - attributed, so a reader knows who said what. */
function roleSection(result: ReviewWorkerResult): string[] {
  const name = reviewerName(result.role);
  if (result.status === "incomplete") {
    return [`**${name}** (\`${result.role}\`) - incomplete (${result.reason})`];
  }
  const count = result.findings.length;
  const summary =
    count === 0 ? "complete, no findings" : `complete, ${count} finding${count === 1 ? "" : "s"}`;
  return [`**${name}** (\`${result.role}\`) - ${summary}`, ...result.findings.map(findingLine)];
}

/**
 * Render one review pass as the source-issue comment. Pure and deterministic, so the runner's only job is to
 * post the returned string: the report format, the revision pin, the per-role attribution, and the "this does
 * not merge" statement are decided here rather than by whichever caller happens to post it.
 */
export function renderReviewPass(report: ReviewPassReport): string {
  const lines: string[] = [
    `## Dark Factory review - pass ${report.pass}`,
    "",
    `Revision \`${report.headSha.slice(0, 12)}\`, draft pull request #${report.pr}.`,
    "",
    OUTCOME_LINE[report.outcome],
    "",
    "### Findings by role",
    "",
  ];
  // Findings are rendered per role, under the reviewer's name, so attribution cannot be lost in a flat list.
  lines.push(
    ...(report.results.length > 0
      ? report.results.flatMap((result, index) =>
          index === 0 ? roleSection(result) : ["", ...roleSection(result)],
        )
      : ["- none recorded."]),
  );
  if (report.contradictions.length > 0) {
    lines.push(
      "",
      "### Contradictions reconciled",
      "",
      ...report.contradictions.map((note) => `- ${note}`),
    );
  }
  if (report.outcome === "manual-review") {
    const stuck = report.results
      .filter((r) => r.status === "incomplete")
      .map((r) => r.role);
    const why =
      report.reason === "incomplete-review" && stuck.length > 0
        ? `${stuck.join(", ")} did not complete, so this is not a clean pass.`
        : "blocking findings are still open at the pass limit, so this is not a clean pass.";
    lines.push(
      "",
      `> **Manual review required** - ${why} The draft pull request stays open for the operator.`,
    );
  }
  lines.push("", "This review does not merge the pull request.", "");
  return lines.join("\n");
}
