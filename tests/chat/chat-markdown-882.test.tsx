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

  it("does not reinterpret a USER message as markdown", () => {
    useEveAgent.mockReturnValue(agentWith("**not bold** ### not a heading", "user"));
    const { container } = render(<Chat />);

    const text = container.textContent ?? "";
    expect(text).toContain("**not bold** ### not a heading");
    expect(container.querySelector("h3")).toBeNull();
  });
});
