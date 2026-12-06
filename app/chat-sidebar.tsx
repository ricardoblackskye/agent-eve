"use client";

/**
 * Eve chat — the collapsible sidebar (#912 R1).
 *
 * Presentational only: it renders what it is given and reports intent through callbacks. Fetching, selection
 * and the conversation itself belong to the shell, so this component stays testable without a session.
 *
 * `Library` is enabled in R2 (#915): the shell decides what is on screen and this reports the intent, the
 * same as every other control here.
 */

export interface ChatSummary {
  id: string;
  title: string;
  sessionId: string;
  updatedAt: string;
  repoSlug?: string;
}

export interface ChatSidebarProps {
  chats: readonly ChatSummary[];
  selectedId: string | null;
  collapsed: boolean;
  loading: boolean;
  error: string | null;
  onSelect: (chat: ChatSummary) => void;
  onNewChat: () => void;
  onToggle: () => void;
  /** True while the Library view is on screen, so the entry can mark itself current. */
  libraryActive: boolean;
  onOpenLibrary: () => void;
}

export function ChatSidebar({
  chats,
  selectedId,
  collapsed,
  loading,
  error,
  onSelect,
  onNewChat,
  onToggle,
  libraryActive,
  onOpenLibrary,
}: ChatSidebarProps) {
  return (
    <aside className="chat-sidebar" data-collapsed={collapsed ? "true" : "false"}>
      <header className="chat-sidebar-header">
        <button
          type="button"
          className="sidebar-toggle"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-controls="chat-sidebar-body"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? "\u00bb" : "\u00ab"}
        </button>
        {!collapsed && <span className="sidebar-app-title">Eve</span>}
      </header>

      <div id="chat-sidebar-body" className="chat-sidebar-body">
        <nav className="sidebar-nav" aria-label="Chat navigation">
          <button type="button" className="sidebar-new-chat" onClick={onNewChat}>
            New Chat
          </button>
          <button
            type="button"
            className="sidebar-item sidebar-library"
            data-selected={libraryActive ? "true" : "false"}
            aria-current={libraryActive ? "true" : undefined}
            onClick={onOpenLibrary}
            title="Images and documents an agent surfaced in your chats."
          >
            Library
          </button>
        </nav>

        {/* `All` is a section header over the conversation list, not a nav item. */}
        <section className="sidebar-section" aria-label="Previous chats">
          <h2 className="sidebar-section-title">All</h2>
          {loading && <p className="sidebar-empty">Loading chats&hellip;</p>}
          {error && (
            <p className="sidebar-empty sidebar-error" role="alert">
              {error}
            </p>
          )}
          {!loading && !error && chats.length === 0 && (
            <p className="sidebar-empty">No previous chats yet.</p>
          )}
          <ul className="sidebar-chats">
            {chats.map((chat) => (
              <li key={chat.id}>
                <button
                  type="button"
                  className="sidebar-chat"
                  data-selected={chat.id === selectedId ? "true" : "false"}
                  aria-current={chat.id === selectedId ? "true" : undefined}
                  onClick={() => onSelect(chat)}
                  title={chat.title}
                >
                  {chat.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </aside>
  );
}
