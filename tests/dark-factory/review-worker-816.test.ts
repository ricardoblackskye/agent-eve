import { readFileSync } from "node:fs";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import type { CostGovernor } from "../../agent/lib/dark-factory/cost-governor";
import { runReviewWorker } from "../../agent/lib/dark-factory/review-worker";

const revision = {
  runId: "run-816",
  repo: "owner/project",
  pr: 42,
  baseSha: "a".repeat(40),
  headSha: "b".repeat(40),
};
// #816: the review input is the revision's DIFF, not the whole file.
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
function fixture(reply = "REVIEW_COMPLETE") {
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: reply }],
      finishReason: { unified: "stop", raw: "stop" },
      usage,
      warnings: [],
    },
  });
  const governor: CostGovernor = {
    id: "fixture",
    period: () => "2026-12",
    admit: vi.fn(async () => ({
      admitted: true,
      reservationId: "reservation",
    })),
    settle: vi.fn(async () => ({ ok: true })),
    status: vi.fn(async () => []),
  };
  const readFile = vi.fn(async () => "export const label = 'Ready';");
  const scope = {
    revision,
    expiresAt: 60_100,
    paths: ["src/chat.ts"],
    reader: { readFile },
    diff: DIFF,
  };
  return {
    model,
    governor,
    readFile,
    scope,
    deps: { model, modelId: "fixture/model", governor, now: () => 100 },
  };
}

describe("#816 governed Dark Factory review worker", () => {
  it.each(["reviewer-security", "reviewer-code", "reviewer-tester"] as const)(
    "runs %s with the original instructions and only its report tool",
    async (role) => {
      const f = fixture();
      expect(
        await runReviewWorker(f.deps, { role, revision, scope: f.scope }),
      ).toEqual({
        role,
        revision,
        status: "complete",
        findings: [],
      });
      expect(f.governor.admit).toHaveBeenCalledWith(
        expect.objectContaining({ category: "pr-review" }),
      );
      expect(f.governor.settle).toHaveBeenCalledWith("reservation", null);
      const [call] = f.model.doGenerateCalls;
      const instructions = readFileSync(
        new URL(
          `../../agent/subagents/${role}/instructions.md`,
          import.meta.url,
        ),
        "utf8",
      );
      expect(call?.prompt).toContainEqual({
        role: "system",
        content: instructions,
      });
      expect(JSON.stringify(call?.prompt)).toContain("+  const label = 'Ready';");
      expect(JSON.stringify(call?.prompt)).toContain(revision.headSha);
      expect(call?.tools?.map((tool) => tool.name)).toEqual(["report_finding"]);
    },
  );

  it("includes the runner's run evidence in the prompt when the scope supplies it (#816)", async () => {
    const f = fixture();
    await runReviewWorker(f.deps, {
      role: "reviewer-tester",
      revision,
      scope: {
        ...f.scope,
        evidence: "EVIDENCE-MARKER: the deterministic checks passed.",
      },
    });
    const [call] = f.model.doGenerateCalls;
    expect(JSON.stringify(call?.prompt)).toContain(
      "EVIDENCE-MARKER: the deterministic checks passed.",
    );
  });

  it("refuses an expired or wrong revision before a read or a model call", async () => {
    const f = fixture();
    for (const scope of [
      { ...f.scope, expiresAt: 100 },
      { ...f.scope, revision: { ...revision, headSha: "c".repeat(40) } },
      { ...f.scope, paths: ["../outside.ts"] },
      { ...f.scope, paths: ["secrets/.env.local"] },
      { ...f.scope, paths: ["src/chat.ts", "C:/outside.ts"] },
    ]) {
      expect(
        await runReviewWorker(f.deps, {
          role: "reviewer-code",
          revision,
          scope,
        }),
      ).toMatchObject({
        status: "incomplete",
        reason: "invalid-scope",
      });
    }
    expect(f.readFile).not.toHaveBeenCalled();
    expect(f.model.doGenerateCalls).toHaveLength(0);
  });

  it("returns a structured, redacted finding from the actual report tool", async () => {
    const f = fixture();
    const sensitive = "fixture-private-value";
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [
            {
              type: "tool-call",
              toolCallId: "finding-1",
              toolName: "report_finding",
              input: JSON.stringify({
                finding: `Unexpected output: ${sensitive}`,
                severity: "advisory",
                cause: "Missing empty state",
                owner: "Developer",
                location: "src/chat.ts:1",
              }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: "tool_calls" },
          usage,
          warnings: [],
        },
        {
          content: [{ type: "text", text: "REVIEW_COMPLETE" }],
          finishReason: { unified: "stop", raw: "stop" },
          usage,
          warnings: [],
        },
      ],
    });
    const result = await runReviewWorker(
      { ...f.deps, model, credentialValues: [sensitive] },
      {
        role: "reviewer-code",
        revision,
        scope: f.scope,
      },
    );
    expect(result).toMatchObject({
      status: "complete",
      findings: [
        {
          severity: "advisory",
          finding: "Unexpected output: [redacted]",
          owner: "Developer",
          // #816 R4: the `path:line` citation the lens is asked for is preserved verbatim.
          location: "src/chat.ts:1",
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain(sensitive);
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it("preserves a bare path location too, never dropping a finding over formatting (#816 R4)", async () => {
    const f = fixture();
    const model = new MockLanguageModelV4({
      doGenerate: [
        {
          content: [
            {
              type: "tool-call",
              toolCallId: "finding-1",
              toolName: "report_finding",
              input: JSON.stringify({
                finding: "The helper name is misleading.",
                severity: "advisory",
                cause: "style",
                owner: "Developer",
                location: "src/chat.ts",
              }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: "tool_calls" },
          usage,
          warnings: [],
        },
        {
          content: [{ type: "text", text: "REVIEW_COMPLETE" }],
          finishReason: { unified: "stop", raw: "stop" },
          usage,
          warnings: [],
        },
      ],
    });
    const result = await runReviewWorker(
      { ...f.deps, model },
      { role: "reviewer-code", revision, scope: f.scope },
    );
    // The schema stays permissive: a bare `path` (no line) is accepted, not rejected.
    expect(result).toMatchObject({
      status: "complete",
      findings: [{ location: "src/chat.ts" }],
    });
  });

  it("does not invoke the model when the existing budget gate refuses admission", async () => {
    const f = fixture();
    vi.mocked(f.governor.admit).mockResolvedValueOnce({
      admitted: false,
      reason: "budget_unavailable",
    });
    expect(
      await runReviewWorker(f.deps, {
        role: "reviewer-security",
        revision,
        scope: f.scope,
      }),
    ).toMatchObject({
      status: "incomplete",
      reason: "budget-refused",
    });
    expect(f.model.doGenerateCalls).toHaveLength(0);
  });

  it("does not turn an unreadable revision or incomplete model response into a clean pass", async () => {
    const f = fixture("I could not finish.");
    // #816: an empty diff is an unreadable revision (nothing to review), not a clean pass.
    expect(
      await runReviewWorker(f.deps, {
        role: "reviewer-security",
        revision,
        scope: { ...f.scope, diff: "   " },
      }),
    ).toMatchObject({
      status: "incomplete",
      reason: "unreadable-revision",
    });
    expect(f.model.doGenerateCalls).toHaveLength(0);
    expect(
      await runReviewWorker(f.deps, {
        role: "reviewer-security",
        revision,
        scope: f.scope,
      }),
    ).toMatchObject({
      status: "incomplete",
      reason: "incomplete-response",
    });
  });
});
