import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

// Mock node-fetch for testing API calls
vi.mock("node-fetch", () => ({
  default: vi.fn(),
}));

describe("PR Reviewer Agent - TDD Tests", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.clearAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe("Workflow File (.github/workflows/pr-reviewer.yml)", () => {
    it("should use Node.js 22 or lts/* instead of 24", () => {
      const workflowPath = path.join(
        process.cwd(),
        ".github",
        "workflows",
        "pr-reviewer.yml",
      );
      const content = fs.readFileSync(workflowPath, "utf8");
      // Prettier (the CI YAML gate) normalises quotes, so accept either.
      expect(content).toMatch(/node-version: ['"]22['"]/);
      expect(content).not.toMatch(/node-version: ['"]24['"]/);
    });

    it("should have explicit cache key for npm ci (recommended)", () => {
      const workflowPath = path.join(
        process.cwd(),
        ".github",
        "workflows",
        "pr-reviewer.yml",
      );
      const content = fs.readFileSync(workflowPath, "utf8");
      // This is a recommendation, so we'll warn if not present but not fail
      if (!content.includes("cache:") || !content.includes("npm")) {
        console.warn(
          "Consider adding explicit cache key for npm ci in workflow file",
        );
      }
    });

    it("should end with a newline", () => {
      const workflowPath = path.join(
        process.cwd(),
        ".github",
        "workflows",
        "pr-reviewer.yml",
      );
      const content = fs.readFileSync(workflowPath, "utf8");
      expect(content.endsWith("\n")).toBe(true);
    });
  });

  describe("PR Reviewer Script (scripts/pr-reviewer.ts)", () => {
    it("should use asynchronous file I/O or justify synchronous usage", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      // Should use async version or have a comment justifying sync usage
      const hasAsyncRead =
        content.includes("fs.promises.readFile") ||
        (content.includes("fs.readFile(") &&
          !content.includes("fs.readFileSync"));
      const hasJustifyingComment = content.includes(
        "// Synchronous is acceptable at startup",
      );

      expect(hasAsyncRead || hasJustifyingComment).toBe(true);
    });

    it("should wrap top-level await in async function or use ES module", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      // Check if it's an ES module
      const isESModule =
        content.includes("import ") &&
        content.includes("from ") &&
        !content.includes("require(");

      // Or check if main logic is wrapped in async function
      const hasAsyncWrapper =
        content.includes("(async () =>") ||
        content.includes("async function") ||
        (content.includes("() => {") &&
          content.includes("await ") &&
          content.includes("})()"));

      expect(isESModule || hasAsyncWrapper).toBe(true);
    });

    it("should add timeout to fetch calls for PR diff", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      // Should use AbortSignal.timeout or similar timeout mechanism
      expect(content).toMatch(/AbortSignal\.timeout|timeout|signal:/);
    });

    // Regression (#87): `effort` is a HINT, not a hard cap. With a 4k budget
    // deepseek-v4.1-flash spent ALL of it on reasoning (finish_reason:
    // "length", reasoning ~16k chars) and returned null content, so every
    // review silently degraded to the stub. The budget must be sized for a
    // capped reasoning spend PLUS a full answer.
    it("sizes max_tokens for a capped reasoning budget plus a full review (#87)", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      const match = content.match(
        /REVIEW_MAX_TOKENS\s*=\s*Number\([^)]*\)\s*\|\|\s*(\d+)/,
      );
      expect(match).not.toBeNull();
      expect(parseInt(match![1], 10)).toBeGreaterThanOrEqual(6000);
    });

    // Regression (#87): reasoning must be HARD-capped in tokens (not merely
    // hinted via `effort`) so the answer always has room, and the total budget
    // must exceed that cap.
    it("hard-caps reasoning tokens so the answer always has budget (#87)", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      // OpenRouter allows only ONE of effort/max_tokens per request (sending
      // both returns HTTP 400), so the script must send the hard cap ALONE.
      expect(content).toMatch(
        /reasoning:\s*\{\s*max_tokens:\s*REVIEW_REASONING_MAX_TOKENS\s*\}/,
      );
      expect(content).not.toMatch(/reasoning:\s*\{[^}]*effort:/);

      const cap = content.match(
        /REVIEW_REASONING_MAX_TOKENS\s*=\s*Number\([^)]*\)\s*\|\|\s*(\d+)/,
      );
      expect(cap).not.toBeNull();
      expect(parseInt(cap![1], 10)).toBeLessThanOrEqual(4000);

      const total = content.match(
        /REVIEW_MAX_TOKENS\s*=\s*Number\([^)]*\)\s*\|\|\s*(\d+)/,
      );
      expect(total).not.toBeNull();
      expect(parseInt(total![1], 10)).toBeGreaterThan(parseInt(cap![1], 10));
    });

    // CodeQL: escaping backticks alone is INCOMPLETE — a preceding backslash can
    // escape the escaping backslash. A single canonical sanitiser (backslashes
    // first, then backticks) must be used by BOTH attempts and the retry.
    it("uses one canonical diff sanitiser for both attempts (CodeQL)", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(/function sanitizeForPrompt\(/);
      expect(content).toMatch(
        /sanitizedPrDiff\s*=\s*sanitizeForPrompt\(reviewDiff\)/,
      );
      expect(content).toMatch(/sanitizeForPrompt\(retry\.diff\)/);
    });

    // AI review of PR #149: if the diff already fits in half the cap, halving it
    // changes nothing, so the "retry" would resend an identical payload and burn
    // an API call to fail the same way. Detect that and skip the wasted call.
    it("skips the retry when halving the diff would change nothing", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(
        /const retryWouldBeIdentical = retry\.diff === reviewDiff/,
      );
      expect(content).toMatch(
        /finishReason === "length" && retryWouldBeIdentical/,
      );
      expect(content).toMatch(
        /finishReason === "length" && !retryWouldBeIdentical/,
      );
      expect(content).toMatch(/Skipping retry:/);
    });

    // #87 ROOT CAUSE: the reviewer must NOT use the project's reasoning model by
    // default — measured on a live 14k-char diff, that model spent its entire
    // completion budget on chain-of-thought and returned NO content (under a cap,
    // under reasoning.effort, and uncapped). A non-reasoning model always answers.
    it("defaults to a NON-reasoning model with a PR_REVIEW_MODEL override (#87)", () => {
      const content = fs.readFileSync(
        path.join(process.cwd(), "scripts", "pr-reviewer.ts"),
        "utf8",
      );

      expect(content).toMatch(/process\.env\.PR_REVIEW_MODEL/);
      expect(content).toMatch(
        /const REVIEW_MODEL = process\.env\.PR_REVIEW_MODEL \|\| "deepseek\/deepseek-chat"/,
      );
      // BOTH LLM call sites (first attempt + retry) must use the resolved model.
      // Scoped to the `postCompletion` calls rather than counting the literal
      // across the whole file, so an unrelated use of the model name (e.g. the
      // usage-ledger telemetry record, #209) cannot weaken this assertion.
      const llmCalls = content.split("await postCompletion(").slice(1);
      expect(llmCalls).toHaveLength(2);
      for (const call of llmCalls) {
        expect(call).toMatch(/model: REVIEW_POLICY\.model,/);
      }
      // The policy is OPT-IN: with no DF_LLM_* set it resolves to REVIEW_MODEL.
      expect(content).toMatch(
        /resolveReviewRequestPolicy\(process\.env, REVIEW_MODEL\)/,
      );
      // The project's reasoning model must no longer be wired into this script.
      expect(content).not.toMatch(/MODEL_NAME \|\| DEFAULT_MODEL_ID/);
    });

    // AI review of PR #149 (valid finding): the generic "no content" reason used
    // to clobber the specific length-exhausted reason set when the retry was
    // skipped, so the posted comment misreported the cause.
    it("does not clobber the length-exhausted fallback reason", () => {
      const content = fs.readFileSync(
        path.join(process.cwd(), "scripts", "pr-reviewer.ts"),
        "utf8",
      );
      expect(content).toMatch(
        /else if \(!content && finishReason !== "length"\)/,
      );
    });

    // #87: on a length-exhausted response the script must RETRY with a smaller
    // diff instead of immediately posting the structural stub.
    it("retries on an empty length-exhausted response instead of stubbing (#87)", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(/finishReason\s*===\s*"length"/);
      // The retry must shrink the diff (reasoning pressure scales with input).
      expect(content).toMatch(
        /truncateDiff\(codeDiff,\s*Math\.floor\(MAX_DIFF_CHARS\s*\/\s*2\)\)/,
      );
    });

    // #87: the fallback must state the real cause. Blaming "model unavailable"
    // is wrong when the model answered HTTP 200 and merely ran out of budget.
    it("states the real cause in the fallback instead of 'model unavailable' (#87)", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).not.toMatch(
        /The AI model was unavailable \(rate-limited or offline\)/,
      );
      expect(content).toMatch(/generateFallbackReview\([^)]*reason/);
      expect(content).toMatch(/\$\{reason\}/);
    });

    // Regression: documentation dominated the diff (a single 70KB plan file
    // pushed one PR past 100KB), the reasoning model exhausted its budget and
    // returned null content. Docs have no code-review value — strip them.
    it("strips documentation files before sending the diff for review", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(/stripDocsFromDiff\(/);
      // The real source line is "/(^|\/)\.hermes\/plans\//i" — assert the
      // plan-directory rule exists without over-specifying escaping.
      expect(content).toMatch(/hermes\\?\/.*plans/);
      expect(content).toMatch(/\.mdx\?/);
      // Must feed the stripped diff into the truncation step, not the raw one.
      expect(content).toMatch(/truncateDiff\(\s*codeDiff/);
    });

    it("should distinguish a null-content response from a malformed one", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      // The old check collapsed "no choices" and "null content" into one
      // generic warning, which hid the real cause. Both must be handled, and
      // the null-content branch must report the finish_reason / reasoning size.
      expect(content).toMatch(/message\.content/);
      expect(content).toMatch(/finish_reason/);
      expect(content).toMatch(/reasoning/);
    });

    it("should centralize model name (not hardcoded)", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      // Should not contain the hardcoded model string
      expect(content).not.toContain("nvidia/nemotron-3-ultra-550b-a55b:free");

      // Should get model from config/environment. The reviewer is deliberately
      // pinned to a non-reasoning model via PR_REVIEW_MODEL (#87) — the project's
      // reasoning model exhausts the completion budget and returns no content.
      expect(content).toMatch(
        /process\.env\.PR_REVIEW_MODEL|process\.env\.OPENROUTER_MODEL|MODEL_NAME|config\.model/,
      );
    });

    it("should sanitize PR diff to prevent prompt injection", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      // Should escape backticks in the diff before using in template literal
      // Simple check for replace or escape function
      expect(content).toMatch(/replace|escape|sanitize/);
    });

    it("should validate OpenRouter response before accessing content", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      // Should check the choices array / message before reading content.
      // Optional chaining (`choices?.[0]?.message`) is the current form and is
      // equivalent in safety to an explicit length check.
      expect(content).toMatch(
        /choices\.length|if\s*!\(choices|choices\?\.\[0\]\?\.message/,
      );
    });

    it("should add User-Agent header to GitHub API calls", () => {
      // #859: the diff fetch (the GitHub API call) now lives in pr-reviewer-diff.ts,
      // which sets the User-Agent on every attempt.
      const content = fs.readFileSync(
        path.join(process.cwd(), "scripts", "pr-reviewer-diff.ts"),
        "utf8",
      );

      // Should include User-Agent in headers
      expect(content).toMatch(/User-Agent.*agent-eve|"User-Agent"/);
    });

    it("should handle large diffs (truncation or summarization)", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      // Should have logic to handle large diffs
      expect(content).toMatch(
        /maxDiffLength|truncate|substring|\.length\s*>\s*\d+/,
      );
    });

    // Regression: the previous "large diff" guard was a console.log placed
    // AFTER the API call — it never truncated anything, so a regex-only test
    // passed while real reviews failed. Assert the cap is actually applied to
    // what gets sent, not merely mentioned.
    it("truncates the diff BEFORE sending it to the model", async () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const source = fs.readFileSync(scriptPath, "utf8");

      // The sanitized diff that reaches the prompt must derive from a
      // truncated value, not the raw diff.
      expect(source).toMatch(
        /sanitizedPrDiff\s*=\s*sanitizeForPrompt\(reviewDiff\)/,
      );
      expect(source).toMatch(/truncateDiff\(/);
      // And the cap must be small enough to leave room for reasoning tokens.
      const cap = source.match(
        /MAX_DIFF_CHARS\s*=\s*Number\([^)]*\)\s*\|\|\s*(\d+)/,
      );
      expect(cap).not.toBeNull();
      expect(parseInt(cap![1], 10)).toBeLessThanOrEqual(20000);
    });
  });

  describe("Test File (tests/pr-reviewer.test.ts)", () => {
    it("should avoid dynamic import after mocks", () => {
      const testPath = path.join(process.cwd(), "tests", "pr-reviewer.test.ts");
      const content = fs.readFileSync(testPath, "utf8");

      // Should not use await import after mocks are set up
      expect(content).not.toMatch(/await\s+import\(/);

      // Should use regular import or vi.hoisted
      expect(content).toMatch(/import.*from|vi\.hoisted/);
    });

    it("should test behavior, not just existence", () => {
      // This test will verify that we actually test the agent's behavior
      // For now, we'll check if the test file has meaningful assertions
      const testPath = path.join(process.cwd(), "tests", "pr-reviewer.test.ts");
      const content = fs.readFileSync(testPath, "utf8");

      // Should have more than just existence checks
      const meaningfulAssertions =
        content.match(/expect\([^)]+\)\.to(?:Be|Have|Contain|Match|Throw)/g) ||
        [];

      expect(meaningfulAssertions.length).toBeGreaterThan(1);
    });
  });

  describe("PR Reviewer Grounding and Anti-Hallucination Rules (#182)", () => {
    it("includes Node.js runtime grounding and single-threaded awareness in the system prompt", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(/single-threaded/i);
      expect(content).toMatch(/thread safety/i);
    });

    it("instructs the reviewer to output LGTM when code is clean and defect-free", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(/LGTM/i);
      expect(content).toMatch(
        /HIGH PRECISION OVER HIGH RECALL|do not fabricate/i,
      );
    });

    it("forbids subjective architectural nitpicks and bikeshedding in guidelines", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(/VERIFY BEFORE ASSERTING/i);
      expect(content).toMatch(/DO NOT NITPICK OR DICTATE TASTE/i);
    });
  });

  describe("Structured Severity Classification (#182)", () => {
    it("instructs the reviewer to tag findings with [BLOCKER] or [SUGGESTION]", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(/\[BLOCKER\]/);
      expect(content).toMatch(/\[SUGGESTION\]/);
    });

    it("distinguishes between blocking bugs and non-blocking suggestions in summary output", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(/formatStructuredReview/);
    });
  });

  describe("Self-Correction Verification Filter (#182)", () => {
    it("defines a verification filter that purges false positive findings", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(/filterFalsePositives/);
      expect(content).toMatch(/PR_REVIEW_VERIFY/);
    });

    it("filters out invalid thread-safety claims on Node.js code", () => {
      const scriptPath = path.join(process.cwd(), "scripts", "pr-reviewer.ts");
      const content = fs.readFileSync(scriptPath, "utf8");

      expect(content).toMatch(/thread-safety|thread safety/i);
    });
  });
  describe("Transient model-error retry (#191)", () => {
    it("imports the retry policy module", () => {
      const src = fs.readFileSync(
        path.join(process.cwd(), "scripts", "pr-reviewer.ts"),
        "utf8",
      );
      expect(src).toMatch(/from "\.\/pr-reviewer-retry"/);
      expect(src).toMatch(/isTransientModelError/);
      expect(src).toMatch(/retryDelayMs/);
    });

    it("routes both model calls through the retrying wrapper", () => {
      const src = fs.readFileSync(
        path.join(process.cwd(), "scripts", "pr-reviewer.ts"),
        "utf8",
      );
      expect(src.match(/await postCompletion\(/g) || []).toHaveLength(2);
      expect(src).toMatch(/AbortSignal\.timeout/);
    });

    it("cancels superseded runs for the same PR (workflow concurrency)", () => {
      const wf = fs.readFileSync(
        path.join(process.cwd(), ".github", "workflows", "pr-reviewer.yml"),
        "utf8",
      );
      expect(wf).toMatch(/concurrency:/);
      expect(wf).toMatch(/cancel-in-progress: true/);
      expect(wf).toMatch(/github\.event\.pull_request\.number/);
    });
  });
});
