import type { ReviewPassReport } from "./review-round";
import type { ReviewWorkerResult, WorkerFinding } from "./review-worker";

const OUTCOME_LINE: Record<ReviewPassReport["outcome"], string> = {
  clean: "**Outcome: clean** - no blocking findings outstanding.",
  "repair-required":
    "**Outcome: repair required** - the Developer must address the blocking findings below, then the revision is re-reviewed.",
  "manual-review": "**Outcome: manual review**",
};

function roleLine(result: ReviewWorkerResult): string {
  if (result.status === "incomplete")
    return `- \`${result.role}\`: incomplete (${result.reason})`;
  return `- \`${result.role}\`: complete (${result.findings.length} finding${result.findings.length === 1 ? "" : "s"})`;
}

function findingLine(finding: WorkerFinding): string {
  // The finding text is already credential-redacted by the worker; the renderer only lays it out.
  return `- \`${finding.severity}\` ${finding.location} - ${finding.finding} (cause: ${finding.cause}; owner: ${finding.owner})`;
}

/**
 * Render one review pass as the source-issue comment. Pure and deterministic, so the runner's only job is to
 * post the returned string: the report format, the revision pin, and the "this does not merge" statement are
 * decided here rather than by whichever caller happens to post it.
 */
export function renderReviewPass(report: ReviewPassReport): string {
  const lines: string[] = [
    `## Dark Factory review - pass ${report.pass}`,
    "",
    `Revision \`${report.headSha.slice(0, 12)}\`, draft pull request #${report.pr}.`,
    "",
    OUTCOME_LINE[report.outcome],
  ];
  const findings = [...report.blocking, ...report.advisory];
  lines.push("", "### Findings", "");
  lines.push(
    ...(findings.length > 0 ? findings.map(findingLine) : ["- none reported."]),
  );
  lines.push("", "### Roles", "");
  lines.push(
    ...(report.results.length > 0
      ? report.results.map(roleLine)
      : ["- none recorded."]),
  );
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
