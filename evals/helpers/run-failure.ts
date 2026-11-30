/**
 * #838 - an eval reports WHY its run failed, not only that it did.
 *
 * Eve's eval facts carry `failureCode`, which is the generic `MODEL_SELECTION_FAILED`. The reason behind it is
 * one of the cost governor's five - `not_configured`, `unpriced_model`, `budget_exceeded`, `budget_unavailable`,
 * `tenant_unconfigured` - and it never reaches the eval's output, so in the job summary a budget refusal is
 * indistinguishable from a provider fault. `smoke`'s "the agent replied with nothing" is that emptiness
 * reported instead of its cause.
 *
 * Two sources, because the deployed run produces both shapes:
 *
 * - Eve's failed-step event carries the error's own message, which for a refusal is the governor's
 *   operator-readable text (`<category> cost gate refused the call: <reason>`).
 * - The gate's narration line carries the same reason as `reason=<reason>`, which is what an operator finds by
 *   grepping the deployed function's log.
 *
 * Fail-closed: a failure whose reason cannot be recovered is reported as unattributed, never as a clean pass.
 * An unread failure that reads like a pass is the bug this exists to remove (#816's AC makes the same demand of
 * a review round).
 */

/** The parts of an eval subject this needs. Structural, so any eval handle satisfies it. */
export interface RunFailureFacts {
  readonly status?: string;
  readonly derived?: { readonly failureCode?: string };
  readonly events?: readonly unknown[];
}

/** The shape the repository's eval helpers use for an assertion plus its explanation. */
export interface RunFailureDescription {
  readonly ok: boolean;
  readonly message: string;
}

const REFUSAL_PATTERNS = [
  /cost gate refused the call:?\s*([a-z_]+)/iu,
  /reason=([a-z_]+)/iu,
] as const;

/** Pull the refusal out of whatever an event carries - the typed detail first, then the narration text. */
function refusalReasonFrom(event: unknown): string | undefined {
  if (typeof event !== "object" || event === null) return undefined;
  const candidate = event as {
    message?: unknown;
    details?: { reason?: unknown };
  };
  const typed = candidate.details?.reason;
  if (typeof typed === "string" && typed.length > 0) return typed;
  if (typeof candidate.message !== "string") return undefined;
  for (const pattern of REFUSAL_PATTERNS) {
    const match = pattern.exec(candidate.message);
    if (match?.[1] !== undefined) return match[1];
  }
  return undefined;
}

/** The event recording that the run failed, with whatever code and message it carries. */
function failureEventIn(
  events: readonly unknown[],
): { code?: string; message?: string } | undefined {
  for (const event of events) {
    if (typeof event !== "object" || event === null) continue;
    const candidate = event as {
      type?: unknown;
      code?: unknown;
      message?: unknown;
    };
    if (
      typeof candidate.type !== "string" ||
      !/failed|error/iu.test(candidate.type)
    )
      continue;
    return {
      ...(typeof candidate.code === "string" ? { code: candidate.code } : {}),
      ...(typeof candidate.message === "string"
        ? { message: candidate.message }
        : {}),
    };
  }
  return undefined;
}

/**
 * Describe a run's outcome for an eval assertion. `ok` is true only for a run that did not fail.
 */
export function describeRunFailure(
  subject: RunFailureFacts,
): RunFailureDescription {
  const code = subject.derived?.failureCode;
  // #840: report a failure this helper can EVIDENCE, and never judge an outcome it cannot see.
  // The eval handle does not necessarily carry `status` (the interface's fields are optional, which is why
  // tsc accepts it), and judging from an absent status failed a run that had completed. `t.succeeded()`
  // remains the gate in the evals - it has the real subject - and this helper adds the explanation.
  // `t` exposes the run's events (EvalSessionDriver.events) but not its status or derived facts,
  // so the failure event is the evidence actually available at eval time.
  const failure = failureEventIn(subject.events ?? []);
  const evidenced = failure !== undefined;
  const parked =
    subject.status === "waiting" && code === undefined && failure === undefined;
  const failed = subject.status === "failed" || code !== undefined;
  if (!parked && !failed)
    if (!parked && !failed && !evidenced)
      return { ok: true, message: "no failure is evident in this run" };

  if (parked) {
    return {
      ok: false,
      message:
        "the run parked waiting for a human decision, and this eval does not accept a park as a pass",
    };
  }
  const effective = code ?? failure?.code;
  const where = effective === undefined ? "unknown code" : effective;
  for (const event of subject.events ?? []) {
    const reason = refusalReasonFrom(event);
    if (reason !== undefined) {
      return {
        ok: false,
        message: `run failed (code: ${where}) - the cost gate refused the call (reason=${reason})`,
      };
    }
  }

  return {
    ok: false,
    message:
      `run failed (code: ${where}) and no refusal reason was recoverable from the run's events. ` +
      `The deployed function's log carries it: grep for "[dark-factory] cost gate refused".`,
  };
}
