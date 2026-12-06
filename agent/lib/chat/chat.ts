/**
 * Eve chat — the persisted chat model (#912 R1).
 *
 * A chat is the *index* of an eve session: the framework persists the session itself but exposes no way
 * to list one, so this record is what makes "previous chats" answerable. It carries the resume handle
 * (`sessionId`) and the ownership needed to scope a list.
 *
 * Ownership is stored, not derived. `tenantId` is COPIED from the viewer's membership at creation: a
 * membership's tenant can change, and a chat that silently moved between tenants would be a data-leak
 * shape. Reads are still scoped by the CURRENT membership, so a revoked or moved user sees nothing.
 *
 * The suite has one role label for the agent, and titles are model-generated; see `chat-title.ts`.
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Lower-case and trim an email. The single canonical form, matching `membership.ts`. */
export function normalizeEmail(email: string): string {
  if (typeof email !== "string") {
    throw new InvalidChatError("email must be a string");
  }
  const trimmed = email.trim().toLowerCase();
  if (!EMAIL_RE.test(trimmed)) {
    throw new InvalidChatError(
      `email must be a valid address (received ${JSON.stringify(email)})`,
    );
  }
  return trimmed;
}

/** Shown until a model-generated title lands, and whenever generation fails. */
export const UNTITLED_CHAT_TITLE = "New chat";

/** Titles are a label, not a document. Beyond this they stop being scannable in a list. */
export const CHAT_TITLE_MAX_LENGTH = 120;

export class InvalidChatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidChatError";
  }
}

export interface Chat {
  /** Opaque id. */
  id: string;
  /** Normalised owner email — the scoping identity. */
  email: string;
  /** Copied from the membership at creation. Absent for an operator, who sees every tenant. */
  tenantId?: string;
  /** Canonical lowercase `owner/repo` the chat relates to, when one applies. */
  repoSlug?: string;
  /** Model-generated from a summary of the conversation; `UNTITLED_CHAT_TITLE` until it lands. */
  title: string;
  /** eve's session id — the resume handle. */
  sessionId: string;
  /** ISO-8601 UTC. */
  createdAt: string;
  /** ISO-8601 UTC. */
  updatedAt: string;
  /**
   * ISO-8601 UTC when soft-deleted; absent means live. Every read filters this, so the later delete
   * action needs no migration of live data.
   */
  deletedAt?: string;
}

export function newChatId(): string {
  return crypto.randomUUID();
}

/** Validate an opaque chat id, or throw. */
export function validateChatId(id: string): string {
  if (typeof id !== "string") {
    throw new InvalidChatError("chat id must be a string");
  }
  const trimmed = id.trim().toLowerCase();
  if (!UUID_RE.test(trimmed)) {
    throw new InvalidChatError(
      `chat id must be a UUID (received ${JSON.stringify(id)})`,
    );
  }
  return trimmed;
}

/** Validate an eve session id, or throw. Opaque to us — only its presence matters. */
export function validateSessionId(sessionId: string): string {
  if (typeof sessionId !== "string") {
    throw new InvalidChatError("session id must be a string");
  }
  const trimmed = sessionId.trim();
  if (trimmed.length === 0) {
    throw new InvalidChatError("session id must not be empty");
  }
  return trimmed;
}

/**
 * Validate a title, or throw.
 *
 * A title is never allowed to be empty: the store substitutes `UNTITLED_CHAT_TITLE` rather than storing
 * a blank, so the list never renders an unlabelled row.
 */
export function validateChatTitle(title: string): string {
  if (typeof title !== "string") {
    throw new InvalidChatError("chat title must be a string");
  }
  const trimmed = title.replace(/\s+/g, " ").trim();
  if (trimmed.length === 0) {
    throw new InvalidChatError("chat title must not be empty");
  }
  if (trimmed.length > CHAT_TITLE_MAX_LENGTH) {
    throw new InvalidChatError(
      `chat title must be at most ${CHAT_TITLE_MAX_LENGTH} characters`,
    );
  }
  return trimmed;
}

/** Validate a repo slug, or throw. Mirrors `tenant.ts` normalization so the two agree byte for byte. */
export function normalizeRepoSlug(input: string): string {
  if (typeof input !== "string") {
    throw new InvalidChatError("repository slug must be a string");
  }
  const trimmed = input.trim().toLowerCase();
  if (trimmed.length === 0) {
    throw new InvalidChatError("repository slug must not be empty");
  }
  if (trimmed.length > 200) {
    throw new InvalidChatError("repository slug must be at most 200 characters");
  }
  if (!/^[^/\s]+\/[^/\s]+$/.test(trimmed)) {
    throw new InvalidChatError(
      `repository slug must be "owner/repo" (received ${JSON.stringify(input)})`,
    );
  }
  return trimmed;
}

/** ISO-8601 UTC now. Injected into stores so tests can control time. */
export function nowIso(): string {
  return new Date().toISOString();
}
