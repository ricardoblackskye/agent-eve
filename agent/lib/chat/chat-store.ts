/**
 * Eve chat — the chat store seam (#912 R1).
 *
 * The contract every backend (in-memory, SQLite, Postgres) must satisfy, so the rest of the system never
 * learns which one is configured. Follows `tenant-store.ts` deliberately, including its two error shapes:
 *
 *  - **Invalid input** (a malformed id, email, session id or title) throws `InvalidChatError`. That is a
 *    programmer or configuration defect, and it should be loud.
 *  - **A handled-but-unsuccessful call** (unknown chat, a driver outage) returns `{ ok: false, error }`.
 *    A real driver can also REJECT, so every call is wrapped and converted to this same shape — otherwise
 *    a store outage surfaces as a rejected promise that terminates the caller.
 *
 * "Not found" is NOT an error: `getChat` returns `{ ok: true, value: null }`, so "no such chat" stays
 * distinct from "cannot read the store".
 *
 * ## Scoping is FAIL-CLOSED
 *
 * `listChats` takes the viewer's scope, and the semantics are deliberate:
 *
 *  - `repoSlugs: undefined` — unrestricted. ONLY for an operator, who sees every tenant.
 *  - `repoSlugs: []` — **no repos visible.** Repo-SCOPED chats are excluded, which is the direction that
 *    matters for a leak: an empty entitlement must never mean "all". Chats that name no repo are still the
 *    caller's own, and remain visible — they are isolated by `email`, not by repo.
 *  - `repoSlugs: ["owner/repo"]` — exactly those repos.
 *
 * Soft-deleted chats (`deletedAt`) are filtered on EVERY read, so the later delete action is a UI and
 * endpoint change rather than a migration of live data.
 */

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

export type ChatStoreMode = "memory" | "sqlite" | "postgres";

export type ChatStoreResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export interface CreateChatInput {
  email: string;
  tenantId?: string;
  repoSlug?: string;
  sessionId: string;
  /** Omitted until the model-generated title lands; the store substitutes `UNTITLED_CHAT_TITLE`. */
  title?: string;
  /** Injectable for tests. */
  now?: string;
}

/**
 * The viewer's scope. `repoSlugs: undefined` means unrestricted (operator); an empty array means NO repos.
 * The two are not interchangeable, and the list path must never coerce one into the other.
 */
export interface ListChatsFilter {
  email?: string;
  tenantId?: string;
  repoSlugs?: readonly string[];
}

export interface ChatStore {
  readonly mode: ChatStoreMode;
  readonly id: string;
  createChat(input: CreateChatInput): Promise<ChatStoreResult<Chat>>;
  /** `value: null` means "no such chat" — not an error. */
  getChat(id: string): Promise<ChatStoreResult<Chat | null>>;
  /**
   * The live chat already recorded for a session, if any.
   *
   * Recording must be IDEMPOTENT: the same session can be reported more than once (a reload, a second
   * onSessionChange), and a client-side guard only covers one mount. This is the lookup that makes the write
   * idempotent where the data lives.
   */
  findBySession(email: string, sessionId: string): Promise<ChatStoreResult<Chat | null>>;
  listChats(filter: ListChatsFilter): Promise<ChatStoreResult<Chat[]>>;
  renameChat(id: string, title: string): Promise<ChatStoreResult<Chat>>;
  /** Bump `updatedAt` after a turn settles, so the list orders by real activity. */
  touchChat(id: string, now?: string): Promise<ChatStoreResult<Chat>>;
  /** Present on file-backed adapters; Windows keeps the file locked otherwise. */
  close?(): void;
}

export class ChatStoreConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChatStoreConfigurationError";
  }
}

/** Convert a driver call into the result shape. Callers validate input BEFORE calling this. */
export async function withChatStoreResult<T>(
  call: () => Promise<T>,
): Promise<ChatStoreResult<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** True when a chat is live. Every read path goes through this, so deletion cannot be half-applied. */
export function isChatLive(chat: Chat): boolean {
  return chat.deletedAt === undefined;
}

/** Whether a chat falls inside a filter's scope. Shared by every adapter, so the rule cannot drift. */
export function chatMatchesFilter(chat: Chat, filter: ListChatsFilter): boolean {
  if (!isChatLive(chat)) return false;
  if (filter.email !== undefined && chat.email !== filter.email) return false;
  if (filter.tenantId !== undefined && chat.tenantId !== filter.tenantId) return false;
  if (filter.repoSlugs !== undefined) {
    // Repo scoping REFINES visibility, it does not replace it. A chat with no repo belongs to its owner and
    // is already isolated by the email filter above, so excluding it here would hide every chat a customer
    // has - the sidebar would appear permanently empty. A chat that DOES name a repo must name a visible one.
    if (chat.repoSlug !== undefined && !filter.repoSlugs.includes(chat.repoSlug)) return false;
  }
  return true;
}

/** Newest activity first, with a stable tiebreak so ordering never depends on insertion order. */
function byRecency(a: Chat, b: Chat): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  return a.id < b.id ? 1 : -1;
}

/**
 * In-memory adapter — the default, and what tests use.
 *
 * Writes nowhere external, so an unconfigured deployment cannot accidentally persist chats.
 */
export class InMemoryChatStore implements ChatStore {
  readonly mode: ChatStoreMode = "memory";
  readonly id = "memory";
  private readonly chats = new Map<string, Chat>();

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
    this.chats.set(chat.id, chat);
    return { ok: true, value: chat };
  }

  async findBySession(email: string, sessionId: string): Promise<ChatStoreResult<Chat | null>> {
    const owner = normalizeEmail(email);
    const session = validateSessionId(sessionId);
    const found = [...this.chats.values()].find(
      (chat) => chat.email === owner && chat.sessionId === session && isChatLive(chat),
    );
    return { ok: true, value: found ?? null };
  }

  async getChat(id: string): Promise<ChatStoreResult<Chat | null>> {
    const chatId = validateChatId(id);
    const chat = this.chats.get(chatId);
    if (chat === undefined || !isChatLive(chat)) return { ok: true, value: null };
    return { ok: true, value: chat };
  }

  async listChats(filter: ListChatsFilter): Promise<ChatStoreResult<Chat[]>> {
    const matches = [...this.chats.values()]
      .filter((chat) => chatMatchesFilter(chat, filter))
      .sort(byRecency);
    return { ok: true, value: matches };
  }

  async renameChat(id: string, title: string): Promise<ChatStoreResult<Chat>> {
    const chatId = validateChatId(id);
    const nextTitle = validateChatTitle(title);
    const chat = this.chats.get(chatId);
    if (chat === undefined || !isChatLive(chat)) {
      return { ok: false, error: `chat ${chatId} not found` };
    }
    const updated: Chat = { ...chat, title: nextTitle, updatedAt: nowIso() };
    this.chats.set(chatId, updated);
    return { ok: true, value: updated };
  }

  async touchChat(id: string, now?: string): Promise<ChatStoreResult<Chat>> {
    const chatId = validateChatId(id);
    const chat = this.chats.get(chatId);
    if (chat === undefined || !isChatLive(chat)) {
      return { ok: false, error: `chat ${chatId} not found` };
    }
    const updated: Chat = { ...chat, updatedAt: now ?? nowIso() };
    this.chats.set(chatId, updated);
    return { ok: true, value: updated };
  }
}
