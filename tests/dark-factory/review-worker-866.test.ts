/**
 * #866 — a lens that reports several findings must still be able to complete.
 *
 * The worker reports one finding per tool-call step, so finishing needs `findings + 1` steps. The step budget
 * was 4 while the findings budget was 20, so a lens reporting 4 or more findings could never complete and the
 * pass fell to manual review: a correct change could never reach a clean verdict. The guard also collapsed four
 * distinct failure shapes into one opaque reason, so a repeat was unattributable.
 */
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import type { CostGovernor } from "../../agent/lib/dark-factory/cost-governor";
import { runReviewWorker } from "../../agent/lib/dark-factory/review-worker";

const revision = {
  runId: "run-866",
  repo: "owner/project",
  pr: 42,
  baseSha: "a".repeat(40),
  headSha: "b".repeat(40),
};
const DIFF = [
  "diff --git a/src/chat.ts b/src/chat.ts",
  "--- a/src/chat.ts",
  "+++ b/src/chat.ts",
  "@@ -1,3 +1,3 @@",
  "-  const label = 'Old';",
  "+  const label = 'Ready';",
].join("\n");
const usage = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 2, text: 2, reasoning: undefined },
};

function governor(): CostGovernor {
  return {
    id: "fixture",
    period: () => "2026-12",
    admit: vi.fn(async () => ({
      admitted: true,
      reservationId: "reservation",
    })),
    settle: vi.fn(async () => ({ ok: true })),
    status: vi.fn(async () => []),
  };
}

function scope() {
  return {
    revision,
    expiresAt: 60_100,
    paths: ["src/chat.ts"],
    reader: { readFile: vi.fn(async () => "content") },
    diff: DIFF,
  };
}

/** A lens that reports `count` findings, one per step, then ends with the completion marker. */
function reportingModel(count: number) {
  const steps = [];
  for (let i = 0; i < count; i += 1) {
    steps.push({
      content: [
        {
          type: "tool-call" as const,
          toolCallId: `finding-${i}`,
          toolName: "report_finding",
          input: JSON.stringify({
            finding: `Finding number ${i}.`,
            severity: "advisory",
            cause: "A cause.",
            owner: "Developer",
            location: `src/chat.ts:${i + 1}`,
          }),
        },
      ],
      finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
      usage,
      warnings: [],
    });
  }
  steps.push({
    content: [{ type: "text" as const, text: "REVIEW_COMPLETE" }],
    finishReason: { unified: "stop" as const, raw: "stop" },
    usage,
    warnings: [],
  });
  return new MockLanguageModelV4({ doGenerate: steps });
}

describe("#866 a lens with several findings can still complete", () => {
  it("completes a lens that reports more findings than the old step budget allowed", async () => {
    const result = await runReviewWorker(
      {
        model: reportingModel(6),
        modelId: "fixture/model",
        governor: governor(),
        now: () => 100,
      },
      { role: "reviewer-code", revision, scope: scope() },
    );
    expect(result).toMatchObject({ status: "complete" });
    if (result.status !== "complete") throw new Error("expected a complete result");
    expect(result.findings).toHaveLength(6);
  });

  it("names the failed condition when a lens cannot complete", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: {
        content: [{ type: "text", text: "I could not finish." }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      },
    });
    const result = await runReviewWorker(
      { model, modelId: "fixture/model", governor: governor(), now: () => 100 },
      { role: "reviewer-code", revision, scope: scope() },
    );
    expect(result).toMatchObject({
      status: "incomplete",
      reason: "incomplete-response",
    });
    if (result.status !== "incomplete") throw new Error("expected an incomplete result");
    expect(result.detail).toContain("REVIEW_COMPLETE");
  });
});
