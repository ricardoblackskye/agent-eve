// @vitest-environment jsdom
/**
 * #882 - the chat renders the agent's markdown.
 *
 * RED first: `app/chat.tsx` pipes each text part into a `<p>` with no markdown pass, so a structured reply
 * arrives as one block. These assertions fail until that changes.
 *
 * `useEveAgent` is mocked rather than driven, because the subject is the rendering of a reply, not the
 * transport that supplies it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { useEveAgent } = vi.hoisted(() => ({ useEveAgent: vi.fn() }));
vi.mock("eve/react", () => ({ useEveAgent }));

import { Chat } from "../../app/chat";

function agentWith(text: string, role: "assistant" | "user" = "assistant") {
  return {
    status: "idle",
    error: null,
    messages: [{ id: "m1", role, parts: [{ id: "p1", type: "text", text }] }],
    send: vi.fn(),
  };
}

const MARKDOWN = [
  "### Blocking questions",
  "",
  "**Footer content** needs a decision, and `provider` is the other one.",
  "",
  "- one",
  "- two",
  "",
  "```",
  "fenced",
  "```",
  "",
  "[Documentation](/documentation)",
  "",
  "| # | Given | When | Then |",
  "|---|-------|------|------|",
  "| 1 | a reply has a table | it renders | the cells are cells, not pipes |",
].join("\n");

describe("#882 the chat renders the agent's markdown", () => {
  it("renders the block structure of a markdown reply", () => {
    useEveAgent.mockReturnValue(agentWith(MARKDOWN));
    const { container } = render(<Chat />);

    expect(container.querySelector("h3")).toBeTruthy();
    expect(container.querySelector("ul li")).toBeTruthy();
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(container.querySelector("pre code, pre")).toBeTruthy();
    expect(container.querySelector('a[href="/documentation"]')).toBeTruthy();
    expect(container.querySelector("strong")).toBeTruthy();
  });

  it("renders a GFM table as a table, the shape an Acceptance Criteria reply arrives in", () => {
    useEveAgent.mockReturnValue(agentWith(MARKDOWN));
    const { container } = render(<Chat />);

    expect(container.querySelector("table")).toBeTruthy();
    const headers = [...container.querySelectorAll("th")].map((el) => el.textContent);
    expect(headers).toEqual(["#", "Given", "When", "Then"]);

    const cells = [...container.querySelectorAll("tbody td")].map((el) => el.textContent);
    expect(cells).toEqual([
      "1",
      "a reply has a table",
      "it renders",
      "the cells are cells, not pipes",
    ]);

    // the delimiter row must be consumed by the parser, not left as text
    expect(container.textContent).not.toContain("|---|---|");
  });

  it("leaves no raw markdown markers in the rendered text", () => {
    useEveAgent.mockReturnValue(agentWith(MARKDOWN));
    const { container } = render(<Chat />);

    const text = container.textContent ?? "";
    expect(text).not.toContain("###");
    expect(text).not.toContain("**");
    expect(text).not.toContain("```");
    expect(text).not.toContain("](/documentation)");
    expect(text).toContain("Blocking questions");
    expect(text).toContain("Documentation");
  });

  it("scopes the role label, so a reply's bold is not styled as a label", () => {
    // The label was a bare `.message strong` rule (display:block, uppercase, 0.6 opacity). With markdown
    // rendering, every **bold** in a reply matches that rule and becomes a block uppercase label, so the
    // label needs a class of its own before the rendering change can land.
    const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
    expect(css).not.toMatch(/\.message\s+strong\s*\{/);
    expect(css).toMatch(/\.message-role\s*\{/);
  });

  it("gives the role label its own class, and leaves a reply's bold alone", () => {
    useEveAgent.mockReturnValue(agentWith(MARKDOWN));
    const { container } = render(<Chat />);

    const label = container.querySelector(".message-role");
    expect(label?.textContent).toBe("Eve");

    // a **bold** in the reply is a plain <strong>, not the label
    const bold = [...container.querySelectorAll("strong")].filter(
      (el) => !el.classList.contains("message-role"),
    );
    expect(bold.length).toBeGreaterThan(0);
    expect(bold[0]?.textContent).toBe("Footer content");
  });

  it("does not reinterpret a USER message as markdown", () => {
    useEveAgent.mockReturnValue(agentWith("**not bold** ### not a heading", "user"));
    const { container } = render(<Chat />);

    const text = container.textContent ?? "";
    expect(text).toContain("**not bold** ### not a heading");
    expect(container.querySelector("h3")).toBeNull();
  });
});
