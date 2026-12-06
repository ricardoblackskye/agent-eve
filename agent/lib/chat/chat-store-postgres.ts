/**
 * Eve chat — PostgreSQL chat store (deployed) (#912 R1).
 *
 * Standard `pg` only; no vendor SDK. The schema is also shipped as a source-controlled migration
 * (`db/migrations/012_df_chats.sql`, RLS enabled with no public policies); `ensureSchema` keeps local and
 * integration runs working without a separate migrate step. The connection stays server-side — there is no
 * browser-to-Postgres path.
 *
 * Every read filters `deleted_at IS NULL` in the SQL itself, so no caller can forget the soft-delete rule.
 */

import { Pool, type Pool as PoolType } from "pg";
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

const SCHEMA = `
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

export interface PostgresChatStoreOptions {
  connectionString: string;
  /** Diagnostic id for error messages. */
  id?: string;
}

export class PostgresChatStore implements ChatStore {
  readonly mode: ChatStoreMode = "postgres";
  readonly id: string;
  private readonly connectionString: string;
  private pool: PoolType | null = null;
  private schemaReady = false;

  constructor(options: PostgresChatStoreOptions) {
    this.connectionString = options.connectionString;
    this.id = options.id ?? "postgres";
  }

  /** Opened lazily, so an unreachable database fails the call rather than the import. */
  private handle(): PoolType {
    this.pool ??= new Pool({ connectionString: this.connectionString });
    return this.pool;
  }

  private async ensureSchema(): Promise<void> {
    if (this.schemaReady) return;
    await this.handle().query(SCHEMA);
    this.schemaReady = true;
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
      await this.ensureSchema();
      await this.handle().query(
        `INSERT INTO df_chats (id, email, tenant_id, repo_slug, title, session_id, created_at, updated_at, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL)`,
        [
          chat.id,
          chat.email,
          chat.tenantId ?? null,
          chat.repoSlug ?? null,
          chat.title,
          chat.sessionId,
          chat.createdAt,
          chat.updatedAt,
        ],
      );
      return chat;
    });
  }

  async findBySession(email: string, sessionId: string): Promise<ChatStoreResult<Chat | null>> {
    const owner = normalizeEmail(email);
    const session = validateSessionId(sessionId);
    return withChatStoreResult(async () => {
      await this.ensureSchema();
      const result = await this.handle().query<ChatRow>(
        `SELECT * FROM df_chats WHERE email = $1 AND session_id = $2 AND deleted_at IS NULL`,
        [owner, session],
      );
      const row = result.rows[0];
      return row === undefined ? null : rowToChat(row);
    });
  }

  async getChat(id: string): Promise<ChatStoreResult<Chat | null>> {
    const chatId = validateChatId(id);
    return withChatStoreResult(async () => {
      await this.ensureSchema();
      const result = await this.handle().query<ChatRow>(
        `SELECT * FROM df_chats WHERE id = $1 AND deleted_at IS NULL`,
        [chatId],
      );
      const row = result.rows[0];
      return row === undefined ? null : rowToChat(row);
    });
  }

  async listChats(filter: ListChatsFilter): Promise<ChatStoreResult<Chat[]>> {
    return withChatStoreResult(async () => {
      const where: string[] = ["deleted_at IS NULL"];
      const params: (string | null)[] = [];
      if (filter.email !== undefined) {
        params.push(filter.email);
        where.push(`email = $${params.length}`);
      }
      if (filter.tenantId !== undefined) {
        params.push(filter.tenantId);
        where.push(`tenant_id = $${params.length}`);
      }
      if (filter.repoSlugs !== undefined) {
        // Repo scoping REFINES visibility, it does not replace it - `repo_slug IN (...)` alone is wrong,
        // because SQL never matches NULL, so a repo-less chat would vanish from its own owner's list.
        const slugs = filter.repoSlugs.map((slug) => normalizeRepoSlug(slug));
        if (slugs.length === 0) {
          where.push("repo_slug IS NULL");
        } else {
          params.push(...slugs);
          const placeholders = slugs
            .map((_, i) => `$${params.length - slugs.length + i + 1}`)
            .join(", ");
          where.push(`(repo_slug IS NULL OR repo_slug IN (${placeholders}))`);
        }
      }

      await this.ensureSchema();
      const result = await this.handle().query<ChatRow>(
        `SELECT * FROM df_chats WHERE ${where.join(" AND ")}
         ORDER BY updated_at DESC, id DESC`,
        params,
      );
      return result.rows.map(rowToChat);
    });
  }

  async renameChat(id: string, title: string): Promise<ChatStoreResult<Chat>> {
    const chatId = validateChatId(id);
    const nextTitle = validateChatTitle(title);
    return this.updateOne(chatId, "title = $1, updated_at = $2", [nextTitle, nowIso()]);
  }

  async touchChat(id: string, now?: string): Promise<ChatStoreResult<Chat>> {
    const chatId = validateChatId(id);
    return this.updateOne(chatId, "updated_at = $1", [now ?? nowIso()]);
  }

  private async updateOne(
    chatId: string,
    assignments: string,
    values: string[],
  ): Promise<ChatStoreResult<Chat>> {
    return withChatStoreResult(async () => {
      await this.ensureSchema();
      const params = [...values, chatId];
      const result = await this.handle().query<ChatRow>(
        `UPDATE df_chats SET ${assignments} WHERE id = $${params.length} AND deleted_at IS NULL
         RETURNING *`,
        params,
      );
      const row = result.rows[0];
      if (row === undefined) throw new Error(`chat ${chatId} not found`);
      return rowToChat(row);
    });
  }

  async close(): Promise<void> {
    await this.pool?.end();
    this.pool = null;
    this.schemaReady = false;
  }
}

/** Re-exported so the provider can construct it without importing `pg` directly. */
export { Pool };
