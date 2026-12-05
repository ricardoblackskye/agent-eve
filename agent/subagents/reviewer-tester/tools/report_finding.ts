import { defineTool } from "eve/tools";
import { z } from "zod";
import { credentialValues, redactCredentials } from "../../../lib/dark-factory/sandbox-view";

/**
 * #816 - how the Tester reports, and the one rule its own output obeys.
 *
 * The shape is a schema rather than a request in prose, because "cause and owner are named" (#743) is what
 * makes a finding actionable and routable; a free-text report can omit either and still look complete.
 *
 * The redaction is not a security VERDICT - this role's lens disclaims security entirely. It is output hygiene,
 * and it applies to every reviewer: a finding is read in more places than the code is, and a reviewer that
 * echoes a value it happened to read while reviewing the user-facing structure has disclosed it all the same.
 *
 * NOTE: this file intentionally duplicates `reviewer-security/tools/report_finding.ts`. The shape is
 * factory-wide, and the two copies are a drift risk the moment either changes - a shared module under
 * `agent/lib/dark-factory/` is the right home for it, and extracting it is a follow-up rather than something
 * to fold into this role's introduction.
 */
export const findingSchema = z.object({
  finding: z.string().min(1),
  severity: z.enum(["blocking", "advisory"]),
  cause: z.string().min(1),
  owner: z.string().min(1),
  location: z.string().min(1),
});

export type Finding = z.infer<typeof findingSchema>;

/** Render one finding for the operator. Pure, so the redaction is testable without the model in the loop. */
export function renderFinding(finding: Finding, env: Record<string, string | undefined>): string {
  const text =
    `[${finding.severity}] ${finding.finding} ` +
    `(at ${finding.location}) - cause: ${finding.cause}; owner: ${finding.owner}`;
  return redactCredentials(text, credentialValues(env));
}

export default defineTool({
  description:
    "Report one finding about the Developer's revision - correctness, consistency, maintainability, the " +
    "user-facing states, or design-system and accessibility consistency. Call this once per finding, with the " +
    "mechanism (`cause`) and the party responsible (`owner`) named. Severity is `blocking` only for a defect " +
    "the user or the data will meet; otherwise `advisory`. Do NOT report security findings: that lens belongs " +
    "to reviewer-security. Reporting is not editing - findings are returned for the Developer to apply.",
  inputSchema: findingSchema,
  async execute(finding: Finding) {
    return { reported: true as const, finding: renderFinding(finding, process.env) };
  },
});
