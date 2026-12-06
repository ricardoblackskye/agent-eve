"use client";

/**
 * Eve chat — the chat page shell (#912 R1).
 *
 * Owns the sidebar, the chat list and the selection. The conversation lives in `ChatConversation`, which is
 * REMOUNTED (via `key`) when the selection changes: `useEveAgent` reads its session-shaping options once when
 * it creates its store, so re-binding to another session is a remount, not a prop change. Getting this wrong
 * shows the previous conversation under the new chat's name, which is why the e2e pins it.
 *
 * A chat is RECORDED once eve has issued a session id, and NAMED once its first exchange has settled — never
 * earlier, or the stored handle would point at nothing and the title would summarise an empty conversation.
 */

import { useEveAgent } from "eve/react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getEveChatHeaders } from "./chat-auth";
import { ChatSidebar, type ChatSummary } from "./chat-sidebar";
import {
  ArtifactViewer,
  ChatLibrary,
  type LibraryArtifact,
} from "./chat-library";

/** The placeholder the store uses until a title is generated. Mirrors `chat.ts`. */
const UNTITLED = "New chat";

/** Join an eve message's text parts. */
function textOf(message: { parts: readonly { type: string; text?: string }[] }): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();
}

export function Chat() {
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [selected, setSelected] = useState<ChatSummary | null>(null);
  /**
   * Bumped on every New Chat so the conversation REMOUNTS even when the selection was already null.
   *
   * `selected` stays null after a message is sent in a fresh chat (the chat is recorded but not selected), so
   * the key below is already "new-chat" and clicking New Chat would leave it unchanged - React then reuses the
   * component, and `useEveAgent` (which reads its session options only when mounted) keeps the old session's
   * messages on screen. The counter forces a genuinely fresh mount, and with it a fresh session.
   */
  const [composerKey, setComposerKey] = useState(0);
  // The session the CONVERSATION is mounted on. Set only by selection, never by the live hook: the id the
  // hook reports mid-send must not flow back into props that shape its own store.
  const [mountSessionId, setMountSessionId] = useState<string | null>(null);
  const [activeChat, setActiveChat] = useState<ChatSummary | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [loading, setLoading] = useState(true);
  // `view` decides the main pane: the conversation, or the Library (#915 R2).
  const [view, setView] = useState<"chat" | "library">("chat");
  const [artifacts, setArtifacts] = useState<LibraryArtifact[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [openedArtifact, setOpenedArtifact] = useState<LibraryArtifact | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/chat/chats");
      if (!response.ok) {
        // "You have no chats" and "we could not load your chats" must not look the same.
        setError("Could not load your chats.");
        return;
      }
      const body = (await response.json()) as { chats?: ChatSummary[] };
      setChats(body.chats ?? []);
      setError(null);
    } catch {
      setError("Could not load your chats.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /**
   * Persist the chat once eve has issued a session id.
   *
   * The dedupe is a REF of session ids this component has already sent, NOT a lookup in `chats`. The list is
   * fetched asynchronously, so a closure over it goes stale: `onSessionChange` can fire twice before the first
   * POST's refresh lands, both calls then see a list without the new session, and the same conversation is
   * recorded twice. The e2e caught exactly that as a duplicate row.
   */
  const recorded = useRef<Set<string>>(new Set());
  const record = useCallback(
    async (id: string) => {
      if (recorded.current.has(id)) return;
      recorded.current.add(id);
      try {
        const response = await fetch("/api/chat/chats", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sessionId: id }),
        });
        if (!response.ok) return;
        const body = (await response.json()) as { chat?: ChatSummary };
        if (body.chat) setActiveChat(body.chat);
        await refresh();
      } catch {
        // A failed record costs a list entry, never the conversation.
      }
    },
    [refresh],
  );

  /**
   * Name the chat from its first exchange. The ref makes this once-per-mount, and the route itself refuses to
   * re-title a chat that already has a real title — so a user's rename can never be overwritten.
   */
  const named = useRef(false);
  const nameChat = useCallback(
    async (exchange: { role: "user" | "assistant"; text: string }[]) => {
      if (named.current) return;
      if (activeChat === null || activeChat.title !== UNTITLED) return;
      named.current = true;
      try {
        const response = await fetch(`/api/chat/chats/${activeChat.id}/title`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages: exchange }),
        });
        if (response.ok) await refresh();
      } catch {
        // Generation is best-effort; the placeholder simply stays.
      }
    },
    [activeChat, refresh],
  );

  const refreshLibrary = useCallback(async () => {
    setLibraryLoading(true);
    setLibraryError(null);
    try {
      const response = await fetch("/api/chat/library");
      if (!response.ok) throw new Error("The Library is unavailable.");
      const body = (await response.json()) as { artifacts?: LibraryArtifact[] };
      setArtifacts(body.artifacts ?? []);
    } catch (caught) {
      setLibraryError(caught instanceof Error ? caught.message : "The Library is unavailable.");
    } finally {
      setLibraryLoading(false);
    }
  }, []);

  const openLibrary = useCallback(() => {
    setView("library");
    setOpenedArtifact(null);
    void refreshLibrary();
  }, [refreshLibrary]);

  const startNewChat = useCallback(() => {
    setView("chat");
    setOpenedArtifact(null);
    setSelected(null);
    setMountSessionId(null);
    setActiveChat(null);
    setComposerKey((value) => value + 1);
  }, []);

  return (
    <div className="chat-shell" data-collapsed={collapsed ? "true" : "false"}>
      <ChatSidebar
        chats={chats}
        selectedId={selected?.id ?? null}
        collapsed={collapsed}
        loading={loading}
        error={error}
        onSelect={(chat) => {
          setView("chat");
          setSelected(chat);
          setMountSessionId(chat.sessionId);
          setActiveChat(chat);
        }}
        onNewChat={startNewChat}
        onToggle={() => setCollapsed((value) => !value)}
        libraryActive={view === "library"}
        onOpenLibrary={openLibrary}
      />
      {view === "library" ? (
        <>
          <ChatLibrary
            artifacts={artifacts}
            loading={libraryLoading}
            error={libraryError}
            onOpen={setOpenedArtifact}
          />
          {openedArtifact && (
            <ArtifactViewer artifact={openedArtifact} onClose={() => setOpenedArtifact(null)} />
          )}
        </>
      ) : (
        <ChatConversation
          key={`${selected?.id ?? "new-chat"}:${composerKey}`}
          initialSessionId={mountSessionId}
          onSession={record}
          onFirstExchange={nameChat}
        />
      )}
    </div>
  );
}

function ChatConversation({
  initialSessionId,
  onSession,
  onFirstExchange,
}: {
  initialSessionId: string | null;
  onSession: (sessionId: string) => void;
  onFirstExchange: (exchange: { role: "user" | "assistant"; text: string }[]) => void;
}) {
  const agent = useEveAgent({
    // The proxy is mounted at /api/eve/v1; useEveAgent appends /eve/v1.
    baseUrl: "/api",
    headers: getEveChatHeaders,
    // Cursor 0 is valid: eve replays the session, and a stale cursor only costs a slower lookup.
    ...(initialSessionId === null
      ? {}
      : { initialSession: { sessionId: initialSessionId, streamIndex: 0 }, resume: true }),
    onSessionChange: (session) => {
      if (session?.sessionId) {
        sessionRef.current = session.sessionId;
        onSession(session.sessionId);
      }
    },
  });
  const [input, setInput] = useState("");
  const isBusy = agent.status !== "idle";
  const statusClass = agent.error ? "error" : isBusy ? "streaming" : "ready";

  // The Library captures what a turn SURFACED to the user (#915 R2). A surfaced attachment is a `file`
  // part; only a `data:` URL is taken, so the server never fetches an arbitrary URL on the user's behalf.
  const sessionRef = useRef<string | null>(initialSessionId);
  const captured = useRef(new Set<string>());
  useEffect(() => {
    const sessionId = sessionRef.current;
    if (sessionId === null) return;

    // Record ONE surfaced image or doc. Keyed by its data URL, so a re-render cannot record it twice.
    const recordSurfaced = (source: { url?: string; mediaType?: string; filename?: string }) => {
      if (typeof source.url !== "string" || typeof source.mediaType !== "string") return;
      if (!source.url.startsWith("data:") || captured.current.has(source.url)) return;
      captured.current.add(source.url);
      void fetch("/api/chat/library", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId,
          kind: source.mediaType.startsWith("image/") ? "image" : "doc",
          title: source.filename ?? "Attachment",
          mime: source.mediaType,
          url: source.url,
        }),
      }).catch(() => {
        // A capture that fails costs a Library entry, never the conversation.
      });
    };

    for (const message of agent.messages) {
      for (const part of message.parts) {
        const anyPart = part as {
          type?: string;
          url?: string;
          mediaType?: string;
          filename?: string;
          output?: { mediaType?: string; imageBase64?: string; filename?: string };
        };
        // (1) A user ATTACHMENT: the framework's `file` part.
        if (anyPart.type === "file") {
          recordSurfaced(anyPart);
          continue;
        }
        // (2) A TOOL that PRODUCED an image (#917). Its result is nested in the tool part, so this is a
        //     second source - and it is what makes the tool a pure capability: any tool returning an
        //     image lands in the Library without knowing the Library exists.
        if (anyPart.type === "tool" && typeof anyPart.output?.imageBase64 === "string") {
          recordSurfaced({
            url: `data:${anyPart.output.mediaType};base64,${anyPart.output.imageBase64}`,
            mediaType: anyPart.output.mediaType,
            filename: anyPart.output.filename,
          });
        }
      }
    }
  }, [agent.messages]);

  // The first exchange has settled when both a user and an assistant message exist and nothing is pending.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || isBusy) return;
    const firstUser = agent.messages.find((message) => message.role === "user");
    const firstAssistant = agent.messages.find((message) => message.role === "assistant");
    if (!firstUser || !firstAssistant) return;
    const user = textOf(firstUser);
    const assistant = textOf(firstAssistant);
    if (!user || !assistant) return;
    asked.current = true;
    onFirstExchange([
      { role: "user", text: user },
      { role: "assistant", text: assistant },
    ]);
  }, [agent.messages, isBusy, onFirstExchange]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (text && !isBusy) {
      // Eve exposes the rejection through agent.error as well.
      void agent.send(text).catch(() => {});
      setInput("");
    }
  }

  return (
    <div className="chat-container">
      <header>
        <h1>Eve Agent</h1>
        <span className={`status ${statusClass}`}>
          {agent.status === "idle" ? "Ready" : agent.status}
        </span>
        <img
          className="eve-avatar"
          src="/images/eve-avatar.jpg"
          alt="Eve"
          width={150}
          height={150}
        />
      </header>

      {agent.error && (
        <p className="error-message" role="alert">
          {agent.error.message}
        </p>
      )}

      <main className="messages">
        {agent.messages.length === 0 && (
          <p className="placeholder">Send a message to start chatting.</p>
        )}
        {agent.messages.map((msg) => (
          <article key={msg.id} className={`message ${msg.role}`}>
            <strong className="message-role">
              {msg.role === "assistant" ? "Eve" : msg.role}
            </strong>
            {msg.parts.map((part, i) =>
              part.type !== "text" ? null : msg.role === "assistant" ? (
                <ReactMarkdown key={part.id ?? i} remarkPlugins={[remarkGfm]}>
                  {part.text}
                </ReactMarkdown>
              ) : (
                <p key={part.id ?? i}>{part.text}</p>
              ),
            )}
          </article>
        ))}
      </main>

      <form onSubmit={onSubmit} className="composer">
        <input
          name="message"
          placeholder="Type your message..."
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={isBusy}
        />
        <button type="submit" disabled={isBusy || !input.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}
