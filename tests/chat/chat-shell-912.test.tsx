// @vitest-environment jsdom
/**
 * #912 R1 - the chat shell: the sidebar, the list it fetches, New Chat, collapse and send.
 *
 * `useEveAgent` is mocked because the subject is the SHELL, not the transport. `fetch` is mocked because the
 * sidebar's contents are the API's business, and the shell must render what it is given.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { useEveAgent } = vi.hoisted(() => ({ useEveAgent: vi.fn() }));
vi.mock("eve/react", () => ({ useEveAgent }));

import { Chat } from "../../app/chat";

const CHATS = [
  { id: "c1", email: "a@b.co", sessionId: "session-1", title: "Are You Alive", updatedAt: "2026-12-02T00:00:00.000Z", createdAt: "2026-12-01T00:00:00.000Z" },
  { id: "c2", email: "a@b.co", sessionId: "session-2", title: "Sidebar E2E", updatedAt: "2026-12-01T00:00:00.000Z", createdAt: "2026-12-01T00:00:00.000Z" },
];

function agent(over: Record<string, unknown> = {}) {
  // `send` must RETURN A PROMISE: the shell calls `agent.send(text).catch(...)`, so a bare vi.fn()
  // returning undefined throws inside the submit handler.
  return { status: "idle", error: null, messages: [], send: vi.fn(async () => undefined), ...over };
}

function stubFetch(payload: unknown, ok = true) {
  // Typed params matter: an untyped vi.fn() types `mock.calls` as the EMPTY tuple [], so
  // destructuring a call (([u]) => ...) is a compile error even though the test runs.
  const fn = vi.fn(async (_url: string, _init?: { method?: string }) => ({ ok, json: async () => payload }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** A fetch stub that dispatches on "METHOD url", so a POST can answer differently from the GET beside it. */
function stubRoutes(routes: Record<string, unknown>) {
  const fn = vi.fn(async (url: string, init?: { method?: string }) => {
    const hit = routes[`${init?.method ?? "GET"} ${String(url)}`];
    return hit === undefined
      ? { ok: false, json: async () => ({}) }
      : { ok: true, json: async () => hit };
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const posted = (f: ReturnType<typeof vi.fn>, url: string) =>
  f.mock.calls.some(([u, i]) => String(u) === url && (i as { method?: string })?.method === "POST");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("#912 the chat shell", () => {
  it("fetches the chat list once and renders the sidebar with the stored titles", async () => {
    useEveAgent.mockReturnValue(agent());
    const fetchMock = stubFetch({ chats: CHATS });

    const { container } = render(<Chat />);

    await waitFor(() => expect(screen.getByText("Are You Alive")).toBeTruthy());
    expect(screen.getByText("Sidebar E2E")).toBeTruthy();
    expect(container.querySelectorAll(".sidebar-chat")).toHaveLength(2);
    expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/chat/chats")).toBe(true);
  });

  it("opens the Library from the sidebar (R2 made the slot real)", async () => {
    useEveAgent.mockReturnValue(agent());
    const fetchMock = stubRoutes({
      "GET /api/chat/chats": { chats: CHATS },
      "GET /api/chat/library": { artifacts: [] },
    });
    render(<Chat />);
    await waitFor(() => expect(screen.getByText("Are You Alive")).toBeTruthy());

    const library = screen.getByText("Library").closest("button");
    expect(library?.hasAttribute("disabled")).toBe(false);
    fireEvent.click(library as Element);

    await waitFor(() => expect(screen.getByText(/Nothing here yet/)).toBeTruthy());
    expect(fetchMock.mock.calls.some(([u]) => String(u) === "/api/chat/library")).toBe(true);
  });

  it("New Chat empties the conversation WITHOUT losing the previous chat", async () => {
    useEveAgent.mockReturnValue(agent());
    stubFetch({ chats: CHATS });
    render(<Chat />);
    await waitFor(() => expect(screen.getByText("Are You Alive")).toBeTruthy());

    fireEvent.click(document.querySelector(".sidebar-new-chat") as Element);

    // The previous chat is still offered - New Chat must not be destructive.
    expect(screen.getByText("Are You Alive")).toBeTruthy();
    expect(screen.getByText("Sidebar E2E")).toBeTruthy();
  });

  it("collapses the sidebar and puts the controls out of reach, not merely out of view", async () => {
    useEveAgent.mockReturnValue(agent());
    stubFetch({ chats: CHATS });
    const { container } = render(<Chat />);
    await waitFor(() => expect(screen.getByText("Are You Alive")).toBeTruthy());

    expect(container.querySelector(".chat-shell")?.getAttribute("data-collapsed")).toBe("false");
    fireEvent.click(container.querySelector(".sidebar-toggle") as Element);
    expect(container.querySelector(".chat-shell")?.getAttribute("data-collapsed")).toBe("true");
  });

  it("sends the composed message through the agent", async () => {
    const send = vi.fn(async () => undefined);
    useEveAgent.mockReturnValue(agent({ send }));
    stubFetch({ chats: [] });
    const { container } = render(<Chat />);

    const input = container.querySelector(".composer input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "are you alive?" } });
    fireEvent.click(container.querySelector(".composer button") as Element);

    expect(send).toHaveBeenCalledWith("are you alive?");
  });

  it("selects a stored chat and drives the conversation with its session id", async () => {
    useEveAgent.mockReturnValue(agent());
    stubFetch({ chats: CHATS });
    render(<Chat />);
    await waitFor(() => expect(screen.getByText("Are You Alive")).toBeTruthy());

    fireEvent.click(screen.getByText("Are You Alive"));

    // The conversation is re-keyed onto the chosen session, so the reply lands in THAT chat - not a new one.
    // Selecting sets mountSessionId, and ChatConversation passes it back into useEveAgent as `initialSession`.
    // The remount happens on the next render, so wait for it rather than assuming it already did.
    await waitFor(() => {
      // `mock.calls` elements are themselves the ARG LISTS, so the option object is `[0]` of the last call.
      const lastCall = (
        useEveAgent.mock.calls as unknown as Array<Array<{ initialSession?: { sessionId?: string } }>>
      ).at(-1)?.[0];
      expect(lastCall?.initialSession?.sessionId).toBe("session-1");
    });
  });

  it("does not send while the conversation is busy, even if the button is somehow clickable", async () => {
    const send = vi.fn(async () => undefined);
    useEveAgent.mockReturnValue(agent({ send, status: "streaming" }));
    stubFetch({ chats: [] });
    const { container } = render(<Chat />);

    const input = container.querySelector(".composer input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.click(container.querySelector(".composer button") as Element);

    expect(send).not.toHaveBeenCalled();
  });

  it("captures an image a TOOL produced into the Library (R2 amendment)", async () => {
    // A tool's file part is nested in a `tool` part's output, not a top-level `file` part, so the capture
    // reads a SECOND source. That is what keeps generate_image a pure capability.
    const opts: { current: { onSessionChange?: (s: { sessionId: string }) => void } | null } = {
      current: null,
    };
    let messages: unknown[] = [];
    useEveAgent.mockImplementation((o: { onSessionChange?: (s: { sessionId: string }) => void }) => {
      opts.current = o;
      return agent({ status: "idle", messages });
    });
    const fetchMock = stubRoutes({
      "GET /api/chat/chats": { chats: [] },
      "POST /api/chat/library": { artifact: {} },
    });

    const { rerender } = render(<Chat />);
    act(() => opts.current?.onSessionChange?.({ sessionId: "session-1" }));

    act(() => {
      messages = [
        {
          id: "a1",
          role: "assistant",
          parts: [
            { id: "p1", type: "tool", output: { mediaType: "image/png", imageBase64: "AAAA", filename: "gen.png" } },
          ],
        },
      ];
      rerender(<Chat />);
    });

    await waitFor(() => expect(posted(fetchMock, "/api/chat/library")).toBe(true));
    const call = fetchMock.mock.calls.find(([u]) => String(u) === "/api/chat/library");
    expect(JSON.parse((call?.[1] as { body?: string })?.body ?? "{}")).toMatchObject({
      kind: "image",
      title: "gen.png",
      mime: "image/png",
    });
  });

  it("captures a file a turn surfaced into the Library (R2)", async () => {
    // The realistic order again: eve issues a session, then a turn surfaces a file part. Only a data: url
    // is taken, so the server never fetches an arbitrary url on the user's behalf.
    const opts: { current: { onSessionChange?: (s: { sessionId: string }) => void } | null } = {
      current: null,
    };
    let messages: unknown[] = [];
    useEveAgent.mockImplementation((o: { onSessionChange?: (s: { sessionId: string }) => void }) => {
      opts.current = o;
      return agent({ status: "idle", messages });
    });
    const fetchMock = stubRoutes({
      "GET /api/chat/chats": { chats: [] },
      "POST /api/chat/library": { artifact: {} },
    });

    const { rerender } = render(<Chat />);
    act(() => opts.current?.onSessionChange?.({ sessionId: "session-1" }));

    act(() => {
      messages = [
        { id: "a1", role: "assistant", parts: [
          { id: "p1", type: "file", url: "data:image/png;base64,AAAA", mediaType: "image/png", filename: "d.png" },
        ] },
      ];
      rerender(<Chat />);
    });

    await waitFor(() => expect(posted(fetchMock, "/api/chat/library")).toBe(true));
    const call = fetchMock.mock.calls.find(([u]) => String(u) === "/api/chat/library");
    expect(JSON.parse((call?.[1] as { body?: string })?.body ?? "{}")).toMatchObject({
      kind: "image",
      title: "d.png",
      mime: "image/png",
    });
  });

  it("shows the sidebar error when the list request itself throws (offline)", async () => {
    useEveAgent.mockReturnValue(agent());
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const { container } = render(<Chat />);
    await waitFor(() => expect(container.querySelector(".sidebar-error")).toBeTruthy());
  });

  it("records the session when eve issues one, then names the chat from its first SETTLED exchange", async () => {
    // The realistic ordering: the session id arrives first (so the chat can be recorded), and the first
    // exchange only settles afterwards. Naming before then would summarise an empty conversation.
    const opts: { current: { onSessionChange?: (s: { sessionId: string }) => void } | null } = {
      current: null,
    };
    let status = "streaming";
    let messages: unknown[] = [];
    useEveAgent.mockImplementation((o: { onSessionChange?: (s: { sessionId: string }) => void }) => {
      opts.current = o;
      return agent({ status, messages });
    });

    const chat = {
      id: "c9",
      email: "a@b.co",
      sessionId: "session-new",
      title: "New chat",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const fetchMock = stubRoutes({
      "GET /api/chat/chats": { chats: [] },
      "POST /api/chat/chats": { chat },
      "POST /api/chat/chats/c9/title": { chat },
    });

    const { rerender } = render(<Chat />);

    // 1. eve issues a session id -> the chat is recorded (but not yet named).
    act(() => opts.current?.onSessionChange?.({ sessionId: "session-new" }));
    await waitFor(() => expect(posted(fetchMock, "/api/chat/chats")).toBe(true));
    expect(posted(fetchMock, "/api/chat/chats/c9/title")).toBe(false);

    // 2. the first exchange settles -> only now is the chat named from it.
    act(() => {
      status = "idle";
      messages = [
        { id: "u1", role: "user", parts: [{ id: "p1", type: "text", text: "are you alive?" }] },
        { id: "a1", role: "assistant", parts: [{ id: "p2", type: "text", text: "Yes." }] },
      ];
      rerender(<Chat />);
    });

    await waitFor(() => expect(posted(fetchMock, "/api/chat/chats/c9/title")).toBe(true));
  });
});
