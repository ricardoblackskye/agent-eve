import { describe, it, expect, vi } from "vitest";
import { fetchDiffWithRetry } from "../scripts/pr-reviewer-diff";

// #859: the PR reviewer fetched the diff once and died on any non-OK response, so a
// transient GitHub 503 failed the whole gate. It must retry transient failures using
// the same policy as the model calls, and still fail fast on genuine config errors.

function res(
  status: number,
  body = "",
  headers: Record<string, string> = {},
): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: new Headers(headers),
    text: async () => body,
  } as unknown as Response;
}

describe("fetchDiffWithRetry (#859)", () => {
  it("returns the diff on the first successful fetch, without sleeping", async () => {
    const impl = vi.fn(async () => res(200, "diff --git a/x b/x"));
    const sleep = vi.fn(async () => {});
    const diff = await fetchDiffWithRetry("u", {
      fetchImpl: impl,
      sleep,
      token: "t",
    });
    expect(diff).toBe("diff --git a/x b/x");
    expect(impl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("retries a transient 503 and then succeeds", async () => {
    const impl = vi
      .fn()
      .mockResolvedValueOnce(res(503, "unavailable"))
      .mockResolvedValueOnce(res(200, "diff --git a/x b/x"));
    const sleep = vi.fn(async () => {});
    const onRetry = vi.fn();
    const diff = await fetchDiffWithRetry("u", {
      fetchImpl: impl,
      sleep,
      onRetry,
      token: "t",
    });
    expect(diff).toBe("diff --git a/x b/x");
    expect(impl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(
      expect.objectContaining({ attempt: 1, status: 503 }),
    );
  });

  it("honours Retry-After on a 503", async () => {
    const impl = vi
      .fn()
      .mockResolvedValueOnce(res(503, "", { "retry-after": "2" }))
      .mockResolvedValueOnce(res(200, "D"));
    const sleep = vi.fn(async () => {});
    await fetchDiffWithRetry("u", {
      fetchImpl: impl,
      sleep,
      token: "t",
      capMs: 15000,
    });
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("does not retry a 404 (config error) and fails immediately", async () => {
    const impl = vi.fn(async () => res(404, "nope"));
    const sleep = vi.fn(async () => {});
    await expect(
      fetchDiffWithRetry("u", { fetchImpl: impl, sleep, token: "t" }),
    ).rejects.toThrow(/404/);
    expect(impl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("gives up after maxAttempts on a persistent 503", async () => {
    const impl = vi.fn(async () => res(503, "no"));
    const sleep = vi.fn(async () => {});
    await expect(
      fetchDiffWithRetry("u", {
        fetchImpl: impl,
        sleep,
        token: "t",
        maxAttempts: 3,
      }),
    ).rejects.toThrow(/503/);
    expect(impl).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("retries a network/transport error then succeeds", async () => {
    const impl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(res(200, "diff --git a/n b/n"));
    const sleep = vi.fn(async () => {});
    const diff = await fetchDiffWithRetry("u", {
      fetchImpl: impl,
      sleep,
      token: "t",
    });
    expect(diff).toBe("diff --git a/n b/n");
    expect(impl).toHaveBeenCalledTimes(2);
  });
});
