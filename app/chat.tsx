"use client";

/**
 * Eve chat — the chat page shell (#912 R1).
 *
 * Owns the sidebar, the chat list and the selection. The conversation lives in `ChatConversation`, which is
 * REMOUNTED (via `key`) when the selection changes: `useEveAgent` reads its session-shaping options once when
 * it creates its store, so re-binding to another session is a remount, not a prop change. Getting this wrong
 * shows the previous conversation under the new chat's name, which is why the e2e pins it.
 */

import { useEveAgent } from "eve/react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getEveChatHeaders } from "./chat-auth";
import { ChatSidebar, type ChatSummary } from "./chat-sidebar";

export function Chat() {
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [selected, setSelected] = useState<ChatSummary | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [loading, setLoading] = useState(true);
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
   * Persist the chat once eve has issued a session id. Recording it any earlier would store a handle that
   * points at nothing, so the list would offer a chat that cannot be resumed.
   */
  const record = useCallback(
    async (id: string) => {
      setSessionId(id);
      const created = chats.some((chat) => chat.sessionId === id);
      if (created) return;
      try {
        const response = await fetch("/api/chat/chats", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sessionId: id }),
        });
        if (response.ok) await refresh();
      } catch {
        // A failed record costs a list entry, never the conversation.
      }
    },
    [chats, refresh],
  );

  const startNewChat = useCallback(() => {
    setSelected(null);
    setSessionId(null);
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
          setSelected(chat);
          setSessionId(chat.sessionId);
        }}
        onNewChat={startNewChat}
        onToggle={() => setCollapsed((value) => !value)}
      />
      <ChatConversation
        key={selected?.id ?? "new-chat"}
        initialSessionId={sessionId}
        onSession={record}
      />
    </div>
  );
}

function ChatConversation({
  initialSessionId,
  onSession,
}: {
  initialSessionId: string | null;
  onSession: (sessionId: string) => void;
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
      if (session?.sessionId) onSession(session.sessionId);
    },
  });
  const [input, setInput] = useState("");
  const announced = useRef(false);
  const isBusy = agent.status !== "idle";
  const statusClass = agent.error ? "error" : isBusy ? "streaming" : "ready";

  useEffect(() => {
    if (announced.current) return;
    announced.current = true;
  }, []);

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
