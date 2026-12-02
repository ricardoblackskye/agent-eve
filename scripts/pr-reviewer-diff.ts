/**
 * Retry-wrapped GitHub diff fetch for the PR reviewer (#859).
 *
 * The reviewer fetched the PR diff exactly once and treated any non-OK response as
 * fatal, so a transient GitHub 503 failed the whole PR-reviewer gate. The model
 * calls already retry through ./pr-reviewer-retry (#191); this gives the diff fetch
 * the same treatment, reusing that policy rather than inventing a second one.
 *
 * Failure classification is deliberately identical to the model path: a network/
 * transport error or a 429/5xx is retried with backoff (honouring `Retry-After`);
 * a 4xx config error (401/403/404) is raised immediately and never looped.
 *
 * I/O stays injectable (`fetchImpl`, `sleep`) so the retry behaviour is unit-tested
 * without the network; `scripts/pr-reviewer.ts` supplies the real fetch.
 */
import {
  isTransientModelError,
  parseRetryAfter,
  retryDelayMs,
  RETRY_DEFAULTS,
} from "./pr-reviewer-retry";

export const DIFF_FETCH_DEFAULTS = {
  accept: "application/vnd.github.v3.diff",
  userAgent: "agent-eve-pr-reviewer/1.0",
  timeoutMs: 30000,
} as const;

export interface DiffFetchOptions {
  fetchImpl?: typeof fetch;
  token?: string;
  accept?: string;
  userAgent?: string;
  timeoutMs?: number;
  maxAttempts?: number;
  baseMs?: number;
  capMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (info: {
    attempt: number;
    status: number | null;
    delayMs: number;
  }) => void;
}

/**
 * Fetch a PR diff, retrying transient failures. Resolves with the diff text on
 * success; throws the last error once attempts are exhausted or on a non-transient
 * status.
 */
export async function fetchDiffWithRetry(
  url: string,
  opts: DiffFetchOptions = {},
): Promise<string> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const token = opts.token ?? process.env.GITHUB_TOKEN ?? "";
  const accept = opts.accept ?? DIFF_FETCH_DEFAULTS.accept;
  const userAgent = opts.userAgent ?? DIFF_FETCH_DEFAULTS.userAgent;
  const timeoutMs = opts.timeoutMs ?? DIFF_FETCH_DEFAULTS.timeoutMs;
  const maxAttempts = Math.max(
    1,
    opts.maxAttempts ?? RETRY_DEFAULTS.maxAttempts,
  );
  const sleep =
    opts.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response | null = null;
    let transportError: unknown = null;

    try {
      response = await fetchImpl(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: accept,
          "User-Agent": userAgent,
        },
        signal: controller.signal,
      });
    } catch (error) {
      // No response at all: a network error or our own abort/timeout - transient.
      transportError = error;
    } finally {
      clearTimeout(timer);
    }

    if (transportError === null && response && response.ok) {
      return await response.text();
    }

    // A missing status (network error) maps to null, which the shared policy treats
    // as transient - the same rule the model calls use.
    const status = transportError ? null : (response?.status ?? null);
    const error =
      transportError ??
      new Error(
        `Failed to fetch diff: ${status} ${response?.statusText ?? ""}`.trimEnd(),
      );
    lastError = error;

    const transient = isTransientModelError({ status });
    const isLastAttempt = attempt === maxAttempts;
    if (!transient || isLastAttempt) {
      throw error;
    }

    const retryAfterMs = response
      ? parseRetryAfter(response.headers.get("retry-after"))
      : null;
    const delayMs = retryDelayMs(attempt, {
      retryAfterMs,
      baseMs: opts.baseMs,
      capMs: opts.capMs,
    });
    opts.onRetry?.({ attempt, status, delayMs });
    await sleep(delayMs);
  }

  throw lastError ?? new Error("Failed to fetch diff: exhausted attempts");
}
