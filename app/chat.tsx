"use client";

import { useEveAgent } from "eve/react";
import { useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getEveChatHeaders } from "./chat-auth";

export function Chat() {
  const agent = useEveAgent({
    // The proxy is mounted at /api/eve/v1; useEveAgent appends /eve/v1.
    baseUrl: "/api",
    headers: getEveChatHeaders,
  });
  const [input, setInput] = useState("");
  const isBusy = agent.status !== "idle";
  const statusClass = agent.error ? "error" : isBusy ? "streaming" : "ready";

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
