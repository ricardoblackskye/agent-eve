import type { ReviewWorkerResult, WorkerFinding } from "./review-worker";

/**
 * #863 — reconcile a pass's findings before any of them can fail a change.
 *
 * A review pass can publish findings that contradict each other. On the WebFeedPOC#299 pilot the Code
 * Reviewer reported, for the SAME location, a `blocking` "the footer does not include the attribution
 * line" beside an `advisory` "the footer includes the attribution line". The change was correct; the
 * blocking half was a false positive, and because a blocking finding gates the Definition of Done the run
 * failed a correct change.
 *
 * This reconciles the flat finding list the pass collected: when two findings describe the SAME location
 * and take OPPOSITE positions on it (one asserting something is absent, the other that it is present), the
 * pass has contradicted itself and no finding from that pair is trustworthy enough to block. The blocking
 * finding is downgraded to advisory and the contradiction is surfaced, so a correct change is not failed on
 * a self-contradicting review. The heuristic is deliberately narrow - same location AND opposite polarity -
 * so a genuine blocking bug beside an unrelated advisory at the same file is left untouched.
 *
 * Pure and deterministic: no model call, no I/O. It is a safety net around model output, not a second
 * reviewer, and it never invents a finding.
 */

const ABSENCE =
  /\b(no|not|never|missing|lack(?:s|ing)?|absent|without|omit(?:s|ted)?|fails?\s+to|cannot)\b/i;
const PRESENCE =
  /\b(includes?|included|contains?|has|have|present|adds?|added|exists?|does\s+include)\b/i;

function polarity(text: string): "absence" | "presence" | "unknown" {
  // Negation DOMINATES: "does not include X" matches both keyword sets, and it is an ABSENCE claim. Checking
  // absence first is what makes the contradiction detectable rather than falling through to "unknown".
  if (ABSENCE.test(text)) return "absence";
  if (PRESENCE.test(text)) return "presence";
  return "unknown";
}

function normalizeLocation(location: string): string {
  return location.trim().toLowerCase().replace(/\\/g, "/");
}

/**
 * #863 R4 - a LONE false absence claim is not a contradiction.
 *
 * The contradiction detector above needs TWO opposing findings. A single hallucinated `blocking` that asserts
 * something is absent while quoting a snippet the change actually adds passes it and fails a correct change
 * (the #303 pilot: "the footer does not include `<em>Built by the Dark Factory…</em>`" when the diff adds
 * exactly that). Refute it against the evidence the worker was given - the revision's diff - with no second
 * model call. The rule is deliberately narrow: only a quoted snippet that IS in the diff's ADDED lines refutes
 * an absence claim; a blocking finding with no quoted snippet, or a snippet present only in a removed line, is
 * left untouched.
 */
function addedLines(diff: string): string[] {
  return diff
    .split(/\r?\n/)
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"));
}

function quotedSnippets(text: string): string[] {
  const snippets: string[] = [];
  for (const match of text.matchAll(/`([^`\n]+)`/g)) snippets.push(match[1].trim());
  for (const match of text.matchAll(
    /<[a-zA-Z][\w-]*(?:\s[^>]*)?>[\s\S]*?<\/[a-zA-Z][\w-]*>/g,
  ))
    snippets.push(match[0].trim());
  return snippets.filter((snippet) => snippet.length >= 4);
}

function refutingSnippet(
  text: string,
  added: readonly string[],
): string | undefined {
  return quotedSnippets(text).find((snippet) =>
    added.some((line) => line.includes(snippet)),
  );
}

export interface ReconciledFindings {
  readonly blocking: readonly WorkerFinding[];
  readonly advisory: readonly WorkerFinding[];
  /** Notes about a contradiction that changed a finding's severity, for the published report. */
  readonly contradictions: readonly string[];
}

/** Reconcile the findings of one pass: contradictions cannot gate, and are named rather than hidden. */
export function reconcileFindings(
  results: readonly ReviewWorkerResult[],
  diff = "",
): ReconciledFindings {
  const flat = results
    .filter((result) => result.status === "complete")
    .flatMap((result) => result.findings);

  const byLocation = new Map<string, number[]>();
  flat.forEach((finding, index) => {
    const key = normalizeLocation(finding.location);
    const indices = byLocation.get(key);
    if (indices) indices.push(index);
    else byLocation.set(key, [index]);
  });

  const downgraded = new Set<number>();
  const contradictions: string[] = [];

  for (const [location, indices] of byLocation) {
    if (indices.length < 2) continue;
    const blockings = indices.filter((i) => flat[i].severity === "blocking");
    const advisories = indices.filter((i) => flat[i].severity === "advisory");
    for (const blockingIndex of blockings) {
      const blocking = flat[blockingIndex];
      const blockingPolarity = polarity(`${blocking.finding} ${blocking.cause}`);
      if (blockingPolarity === "unknown") continue;
      const opposed = advisories.find((advisoryIndex) => {
        const other = polarity(
          `${flat[advisoryIndex].finding} ${flat[advisoryIndex].cause}`,
        );
        return other !== "unknown" && other !== blockingPolarity;
      });
      if (opposed === undefined) continue;
      downgraded.add(blockingIndex);
      contradictions.push(
        `A blocking finding and an advisory finding at \`${location}\` contradict each other ` +
          `("${blocking.finding}" vs "${flat[opposed].finding}"). The blocking finding was downgraded ` +
          `to advisory: a self-contradicting pass must not fail the change.`,
      );
    }
  }

  // #863 R4: a LONE false absence claim is not a contradiction. Refute it against the revision's diff - the
  // evidence the worker was given - so a single hallucinated "does not include X" cannot fail a correct change.
  const added = addedLines(diff);
  flat.forEach((finding, index) => {
    if (finding.severity !== "blocking" || downgraded.has(index)) return;
    if (polarity(`${finding.finding} ${finding.cause}`) !== "absence") return;
    const snippet = refutingSnippet(
      `${finding.finding} ${finding.cause}`,
      added,
    );
    if (snippet === undefined) return;
    downgraded.add(index);
    contradictions.push(
      `A blocking finding at \`${normalizeLocation(finding.location)}\` claims \`${snippet}\` is absent, ` +
        `but the revision's diff contains it. The finding was downgraded to advisory: it is refuted by the ` +
        `evidence, not by another finding.`,
    );
  });

  const blocking: WorkerFinding[] = [];
  const advisory: WorkerFinding[] = [];
  flat.forEach((finding, index) => {
    const severity = downgraded.has(index) ? "advisory" : finding.severity;
    if (severity === "blocking") blocking.push(finding);
    else advisory.push(finding);
  });

  return { blocking, advisory, contradictions };
}
