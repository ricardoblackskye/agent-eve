import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";

const dir = path.join(process.cwd(), "agent", "subagents", "product-owner");

describe("product-owner subagent", () => {
  it("has an agent.ts with a required description", () => {
    const src = fs.readFileSync(path.join(dir, "agent.ts"), "utf8");
    // Descriptions may be inline (`description: "..."`) or hoisted to a const
    // (`const description = ...`) so the definition can branch on the cost gate.
    expect(src).toMatch(/(?:description:|\bdescription\s*=)\s*\n?\s*["'`]/);
  });

  it("declares a model", () => {
    const src = fs.readFileSync(path.join(dir, "agent.ts"), "utf8");
    expect(src).toMatch(/model:/);
  });

  it("does not hardcode the model id (sources it from the shared factory)", () => {
    // #878: the env name and the per-role id both moved into agent/subagent-model.ts, so asserting
    // MODEL_NAME in THIS file would now fail for the wrong reason. What stays true here is that the role does
    // not hardcode an id of its own - the factory owns both. The env name itself is pinned in
    // tests/dark-factory/subagent-model-factory-878.test.ts (SUBAGENT_MODEL_ENV === "MODEL_NAME" plus an
    // override case per role).
    const src = fs.readFileSync(path.join(dir, "agent.ts"), "utf8");
    expect(src).toMatch(/subagentModelId\(/);
    expect(src).not.toMatch(/MODEL_ID\s*=\s*["']/);
  });

  it("defaults to DeepSeek V4.1 Flash (not the retired nemotron free model)", () => {
    const src = fs.readFileSync(path.join(dir, "agent.ts"), "utf8");
    // The default is still DEFAULT_MODEL_ID = deepseek/deepseek-v4.1-flash, but since #878 it is resolved
    // through the factory rather than imported here. Assert the factory call, and that no hardcoded
    // old/nemotron id remains.
    expect(src).toMatch(/subagentModelId\(/);
    expect(src).not.toContain("deepseek/deepseek-v4-pro");
    expect(src).not.toContain("nemotron");
  });

  it("has instructions covering all five story sections", () => {
    const src = fs
      .readFileSync(path.join(dir, "instructions.md"), "utf8")
      .toLowerCase();
    for (const section of [
      "intent",
      "acceptance",
      "example",
      "constraint",
      "nfr",
    ]) {
      expect(src).toContain(section);
    }
  });

  it("instructs the agent to pause and ask when data is missing", () => {
    const src = fs
      .readFileSync(path.join(dir, "instructions.md"), "utf8")
      .toLowerCase();
    expect(src).toMatch(/needs_clarification|clarif/);
  });

  it("has all three tools in its tools directory", () => {
    const tools = fs.readdirSync(path.join(dir, "tools"));
    expect(tools).toContain("draft_user_story.ts");
    expect(tools).toContain("publish_story.ts");
    expect(tools).toContain("comment_questions.ts");
  });
});