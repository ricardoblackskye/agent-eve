/**
 * #912 R1 - title generation.
 *
 * The contract that matters: a title is a LABEL and must never be able to break a chat. Generation falls back to
 * the placeholder on every failure path, and the output is clamped and flattened because it renders into one row.
 */
import { describe, expect, it } from "vitest";
import { CHAT_TITLE_MAX_LENGTH, UNTITLED_CHAT_TITLE } from "../../agent/lib/chat/chat";
import {
  buildTitlePrompt,
  generateChatTitle,
  needsGeneratedTitle,
  normalizeGeneratedTitle,
} from "../../agent/lib/chat/chat-title";

describe("#912 a generated title is safe to render", () => {
  it("flattens newlines and strips wrapping quotes", () => {
    expect(normalizeGeneratedTitle('  "Fixing the footer"  ')).toBe("Fixing the footer");
    expect(normalizeGeneratedTitle("Two\nlines")).toBe("Two lines");
    expect(normalizeGeneratedTitle("Trailing punctuation.")).toBe("Trailing punctuation");
  });

  it("clamps an over-long title rather than storing it", () => {
    const clamped = normalizeGeneratedTitle("word ".repeat(80));
    expect(clamped.length).toBeLessThanOrEqual(CHAT_TITLE_MAX_LENGTH);
    expect(clamped.endsWith("\u2026")).toBe(true);
  });

  it("falls back to the placeholder when nothing usable is returned", () => {
    expect(normalizeGeneratedTitle("   ")).toBe(UNTITLED_CHAT_TITLE);
    expect(normalizeGeneratedTitle('""')).toBe(UNTITLED_CHAT_TITLE);
  });
});

describe("#912 generation never throws", () => {
  const exchange = [{ role: "user" as const, text: "Add a footer to the home page" }];

  it("returns the model's title on success", async () => {
    expect(
      await generateChatTitle(exchange, { generate: async () => "Footer attribution" }),
    ).toBe("Footer attribution");
  });

  it("returns the placeholder when the model call FAILS", async () => {
    // A provider outage cannot cost the conversation its chat.
    const title = await generateChatTitle(exchange, {
      generate: async () => {
        throw new Error("provider down");
      },
    });
    expect(title).toBe(UNTITLED_CHAT_TITLE);
  });

  it("returns the placeholder for an empty exchange, without calling the model", async () => {
    let called = false;
    const title = await generateChatTitle([], {
      generate: async () => {
        called = true;
        return "unused";
      },
    });
    expect(title).toBe(UNTITLED_CHAT_TITLE);
    expect(called).toBe(false);
  });
});

describe("#912 the prompt is bounded", () => {
  it("keeps at most the first exchange and clips a long turn", () => {
    const prompt = buildTitlePrompt([
      { role: "user", text: "x".repeat(5000) },
      { role: "assistant", text: "ok" },
      { role: "user", text: "ignored third message" },
    ]);
    expect(prompt).toContain("Assistant: ok");
    expect(prompt).not.toContain("ignored third message");
    expect(prompt.length).toBeLessThan(4100);
  });

  it("treats only the placeholder as needing a title", () => {
    expect(needsGeneratedTitle(UNTITLED_CHAT_TITLE)).toBe(true);
    expect(needsGeneratedTitle("A real title")).toBe(false);
  });
});
