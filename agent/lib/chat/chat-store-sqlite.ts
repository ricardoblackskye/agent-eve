/**
 * Eve chat — local SQLite chat store (#912 R1).
 *
 * File-backed adapter for local development and contract testing. Local-only: the driver factory refuses
 * it in a deployed runtime.
 *
 * Validation happens OUTSIDE the wrapped driver call, so a malformed id or title still throws while a
 * genuine database failure becomes `{ ok: false }`.
 *
 * The connection is opened LAZILY (as the tenant adapter does): an unreachable path must surface as
 * `ok: false` on the call, not as a constructor throw that kills the process at import time.
 */

import { DatabaseSync } from "node:sqlite";
import {
  type Chat,
  UNTITLED_CHAT_TITLE,
  newChatId,
  normalizeEmail,
  normalizeRepoSlug,
  nowIso,
  validateChatId,
  validateChatTitle,
  validateSessionId,
} from "./chat";
import {
  type ChatStore,
  type ChatStoreMode,
  type ChatStoreResult,
  type CreateChatInput,
  type ListChatsFilter,
  withChatStoreResult,
} from "./chat-store";

const SQLITE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS df_chats (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    tenant_id TEXT,
    repo_slug TEXT,
    title TEXT NOT NULL,
    session_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );
  CREATE INDEX IF NOT EXISTS df_chats_email_idx ON df_chats (email);
  CREATE INDEX IF NOT EXISTS df_chats_tenant_idx ON df_chats (tenant_id);
  CREATE INDEX IF NOT EXISTS df_chats_repo_idx ON df_chats (repo_slug);
  -- Adopt the constraint on a database that PREDATES it. Existing duplicates block a unique index, so collapse
  -- them first, keeping the oldest row per (owner, session). Without this an existing database fails to open.
  DELETE FROM df_chats WHERE deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM df_chats k
     WHERE k.deleted_at IS NULL AND k.email = df_chats.email
       AND k.session_id = df_chats.session_id AND k.id < df_chats.id
  );
  -- Live rows only: a soft-deleted chat must not block a new one for the same session.
  CREATE UNIQUE INDEX IF NOT EXISTS df_chats_session_idx
    ON df_chats (email, session_id) WHERE deleted_at IS NULL;
`;

interface ChatRow {
  id: string;
  email: string;
  tenant_id: string | null;
  repo_slug: string | null;
  title: string;
  session_id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function rowToChat(row: ChatRow): Chat {
  return {
    id: row.id,
    email: row.email,
    ...(row.tenant_id === null ? {} : { tenantId: row.tenant_id }),
    ...(row.repo_slug === null ? {} : { repoSlug: row.repo_slug }),
    title: row.title,
    sessionId: row.session_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.deleted_at === null ? {} : { deletedAt: row.deleted_at }),
  };
}

export interface SqliteChatStoreOptions {
  path: string;
  /** Diagnostic id for error messages. */
  id?: string;
  /** Test hook: force the "cannot open" path. */
  openError?: string;
}

export class SqliteChatStore implements ChatStore {
  readonly mode: ChatStoreMode = "sqlite";
  readonly id: string;
  private readonly path: string;
  private openError: string | undefined;
  private db: DatabaseSync | null = null;

  constructor(options: SqliteChatStoreOptions) {
    this.path = options.path;
    this.id = options.id ?? "sqlite";
    this.openError = options.openError;
  }

  private handle(): DatabaseSync | null {
    if (this.db) return this.db;
    if (this.openError) return null;
    try {
      const db = new DatabaseSync(this.path);
      db.exec(SQLITE_SCHEMA);
      this.db = db;
      return db;
    } catch (error) {
      this.openError = error instanceof Error ? error.message : String(error);
      return null;
    }
  }

  async createChat(input: CreateChatInput): Promise<ChatStoreResult<Chat>> {
    const email = normalizeEmail(input.email);
    const sessionId = validateSessionId(input.sessionId);
    const repoSlug =
      input.repoSlug === undefined ? undefined : normalizeRepoSlug(input.repoSlug);
    const title =
      input.title === undefined ? UNTITLED_CHAT_TITLE : validateChatTitle(input.title);
    const at = input.now ?? nowIso();
    const chat: Chat = {
      id: newChatId(),
      email,
      ...(input.tenantId === undefined ? {} : { tenantId: input.tenantId }),
      ...(repoSlug === undefined ? {} : { repoSlug }),
      title,
      sessionId,
      createdAt: at,
      updatedAt: at,
    };

    return withChatStoreResult(async () => {
      const db = this.handle();
      if (!db) throw new Error(`chat store unavailable: ${this.openError}`);
      db.prepare(
        `INSERT INTO df_chats (id, email, tenant_id, repo_slug, title, session_id, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      ).run(
        chat.id,
        chat.email,
        chat.tenantId ?? null,
        chat.repoSlug ?? null,
        chat.title,
        chat.sessionId,
        chat.createdAt,
        chat.updatedAt,
      );
      return chat;
    });
  }

  async findBySession(email: string, sessionId: string): Promise<ChatStoreResult<Chat | null>> {
    const owner = normalizeEmail(email);
    const session = validateSessionId(sessionId);
    return withChatStoreResult(async () => {
      const db = this.handle();
      if (!db) throw new Error(`chat store unavailable: ${this.openError}`);
      const row = db
        .prepare(`SELECT * FROM df_chats WHERE email = ? AND session_id = ? AND deleted_at IS NULL`)
        .get(owner, session) as ChatRow | undefined;
      return row === undefined ? null : rowToChat(row);
    });
  }

  async getChat(id: string): Promise<ChatStoreResult<Chat | null>> {
    const chatId = validateChatId(id);
    return withChatStoreResult(async () => {
      const db = this.handle();
      if (!db) throw new Error(`chat store unavailable: ${this.openError}`);
      // deleted_at is filtered here, not at the caller, so no read path can forget it.
      const row = db
        .prepare(`SELECT * FROM df_chats WHERE id = ? AND deleted_at IS NULL`)
        .get(chatId) as ChatRow | undefined;
      return row === undefined ? null : rowToChat(row);
    });
  }

  async listChats(filter: ListChatsFilter): Promise<ChatStoreResult<Chat[]>> {
    return withChatStoreResult(async () => {
      const where: string[] = ["deleted_at IS NULL"];
      const params: (string | null)[] = [];
      if (filter.email !== undefined) {
        where.push("email = ?");
        params.push(filter.email);
      }
      if (filter.tenantId !== undefined) {
        where.push("tenant_id = ?");
        params.push(filter.tenantId);
      }
      if (filter.repoSlugs !== undefined) {
        // Repo scoping REFINES visibility, it does not replace it. A chat that names no repo is still its
        // owner's and `email` already isolates it - so `repo_slug IN (...)` is wrong here: SQL never matches
        // NULL, and an empty entitlement list would hide every chat the owner has.
        const slugs = filter.repoSlugs.map((slug) => normalizeRepoSlug(slug));
        where.push(
          slugs.length === 0
            ? "repo_slug IS NULL"
            : `(repo_slug IS NULL OR repo_slug IN (${slugs.map(() => "?").join(", ")}))`,
        );
        params.push(...slugs);
      }

      const db = this.handle();
      if (!db) throw new Error(`chat store unavailable: ${this.openError}`);
      const rows = db
        .prepare(
          `SELECT * FROM df_chats WHERE ${where.join(" AND ")}
           ORDER BY updated_at DESC, id DESC`,
        )
        .all(...params) as unknown as ChatRow[];
      return rows.map(rowToChat);
    });
  }

  async renameChat(id: string, title: string): Promise<ChatStoreResult<Chat>> {
    const chatId = validateChatId(id);
    const nextTitle = validateChatTitle(title);
    return this.updateOne(chatId, "title = ?, updated_at = ?", [nextTitle, nowIso()]);
  }

  async touchChat(id: string, now?: string): Promise<ChatStoreResult<Chat>> {
    const chatId = validateChatId(id);
    return this.updateOne(chatId, "updated_at = ?", [now ?? nowIso()]);
  }

  private async updateOne(
    chatId: string,
    assignments: string,
    params: (string | null)[],
  ): Promise<ChatStoreResult<Chat>> {
    return withChatStoreResult(async () => {
      const db = this.handle();
      if (!db) throw new Error(`chat store unavailable: ${this.openError}`);
      const result = db
        .prepare(`UPDATE df_chats SET ${assignments} WHERE id = ? AND deleted_at IS NULL`)
        .run(...params, chatId);
      if (result.changes === 0) throw new Error(`chat ${chatId} not found`);
      const row = db.prepare(`SELECT * FROM df_chats WHERE id = ?`).get(chatId) as
        | ChatRow
        | undefined;
      if (row === undefined) throw new Error(`chat ${chatId} not found`);
      return rowToChat(row);
    });
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}
