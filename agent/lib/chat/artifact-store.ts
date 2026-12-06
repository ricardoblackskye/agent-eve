/**
 * Eve chat - the artifact store (#915, #912 R2).
 *
 * A chat artifact is a document or an image an agent SURFACED to the user. The index lives here (alongside
 * `df_chats`); the image BYTES live in the object store and a row holds only the key. Docs are small enough
 * to keep inline, so `content` holds their text and `storage_path` stays NULL for them.
 *
 * Ownership is the `email` column: the Library is scoped to the SIGNED-IN user, so every read filters by it.
 *
 * Two error shapes, as every store in this repo has:
 * - malformed input THROWS (`InvalidArtifactError`) - a programmer defect, and loud;
 * - a handled but unsuccessful call returns `{ ok: false, error }` - including a driver failure.
 */

import { randomUUID } from "node:crypto";
import { InvalidChatError, normalizeEmail, nowIso, validateSessionId } from "./chat";

export type ArtifactStoreMode = "memory" | "sqlite" | "postgres";

export type ArtifactStoreResult<T> = { ok: true; value: T } | { ok: false; error: string };

export type ArtifactKind = "doc" | "image";

export interface Artifact {
  id: string;
  email: string;
  /** The chat it was surfaced in. A soft link - no cascade, because the artifact belongs to the user. */
  sessionId: string;
  kind: ArtifactKind;
  title: string;
  mime: string;
  sizeBytes: number;
  /** The object key, for an image. NULL for an inline doc. */
  storagePath: string | null;
  /** Inline text, for a doc. NULL for an image - its bytes never enter Postgres. */
  content: string | null;
  createdAt: string;
}

export class InvalidArtifactError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidArtifactError";
  }
}

export class ArtifactStoreConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtifactStoreConfigurationError";
  }
}

export const ARTIFACT_TITLE_MAX_LENGTH = 200;
export const ARTIFACT_CONTENT_MAX_CHARS = 200_000;

export function newArtifactId(): string {
  return `art_${randomUUID().replace(/-/g, "")}`;
}

export function validateArtifactId(id: string): string {
  const trimmed = (id ?? "").trim();
  if (!/^art_[A-Za-z0-9]+$/.test(trimmed)) {
    throw new InvalidArtifactError(`invalid artifact id: ${JSON.stringify(id)}`);
  }
  return trimmed;
}

export function validateArtifactKind(kind: string): ArtifactKind {
  const k = (kind ?? "").trim().toLowerCase();
  if (k !== "doc" && k !== "image") {
    throw new InvalidArtifactError(`invalid artifact kind: ${JSON.stringify(kind)}`);
  }
  return k;
}

export function validateArtifactTitle(title: string): string {
  const t = (title ?? "").trim();
  if (t === "") throw new InvalidArtifactError("artifact title is empty");
  if (t.length > ARTIFACT_TITLE_MAX_LENGTH) {
    throw new InvalidArtifactError(`artifact title exceeds ${ARTIFACT_TITLE_MAX_LENGTH} characters`);
  }
  return t;
}

export function validateMimeType(mime: string): string {
  const t = (mime ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(t)) {
    throw new InvalidArtifactError(`invalid mime type: ${JSON.stringify(mime)}`);
  }
  return t;
}

export function validateSizeBytes(size: number): number {
  if (!Number.isInteger(size) || size < 0) {
    throw new InvalidArtifactError(`invalid size: ${String(size)}`);
  }
  return size;
}

export interface CreateArtifactInput {
  email: string;
  sessionId: string;
  /** Optional: supply the id so an object KEY derived before the call matches the row it is recorded on. */
  id?: string;
  kind: "doc" | "image";
  title: string;
  mime: string;
  sizeBytes: number;
  /** REQUIRED for an image; must be omitted for a doc. */
  storagePath?: string;
  /** REQUIRED for a doc; must be omitted for an image. */
  content?: string;
  now?: string;
}

export interface ListArtifactsFilter {
  /** The signed-in user. The ONLY scope - there is no tenant or repo axis here. */
  email: string;
}

export interface ArtifactStore {
  readonly mode: ArtifactStoreMode;
  createArtifact(input: CreateArtifactInput): Promise<ArtifactStoreResult<Artifact>>;
  getArtifact(id: string): Promise<ArtifactStoreResult<Artifact | null>>;
  listArtifacts(filter: ListArtifactsFilter): Promise<ArtifactStoreResult<Artifact[]>>;
  deleteArtifact(id: string): Promise<ArtifactStoreResult<void>>;
  close?(): Promise<void>;
}

export async function withArtifactStoreResult<T>(call: () => Promise<T>): Promise<ArtifactStoreResult<T>> {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Validate and normalise a create input OUTSIDE the wrapped driver call, so malformed input still throws
 * while a genuine database failure becomes `{ ok: false }` - the rule both SQL adapters follow.
 */
export function normalizeArtifactInput(input: CreateArtifactInput): Artifact {
  const id = input.id === undefined ? newArtifactId() : validateArtifactId(input.id);
  const email = normalizeEmail(input.email);
  const sessionId = validateSessionId(input.sessionId);
  const kind = validateArtifactKind(input.kind);
  const title = validateArtifactTitle(input.title);
  const mime = validateMimeType(input.mime);
  const sizeBytes = validateSizeBytes(input.sizeBytes);
  const at = input.now ?? nowIso();
  const storagePath = (input.storagePath ?? "").trim();
  const content = input.content ?? null;

  if (kind === "image") {
    if (storagePath === "") throw new InvalidArtifactError("an image artifact requires a storagePath");
    if (content !== null) throw new InvalidArtifactError("an image artifact must not carry inline content");
  } else {
    if (content === null || content.trim() === "") {
      throw new InvalidArtifactError("a doc artifact requires inline content");
    }
    if (content.length > ARTIFACT_CONTENT_MAX_CHARS) {
      throw new InvalidArtifactError(`doc content exceeds ${ARTIFACT_CONTENT_MAX_CHARS} characters`);
    }
    if (storagePath !== "") throw new InvalidArtifactError("a doc artifact must not carry a storagePath");
  }

  return {
    id,
    email,
    sessionId,
    kind,
    title,
    mime,
    sizeBytes,
    storagePath: kind === "image" ? storagePath : null,
    content: kind === "doc" ? content : null,
    createdAt: at,
  };
}

/** Newest first, then id DESC - a stable pair, so two artifacts sharing a timestamp keep a fixed order. */
export function compareArtifactsNewestFirst(a: Artifact, b: Artifact): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? 1 : -1;
}

/** The in-memory adapter - the local default and the adapter every test that is not about SQL runs against. */
export class InMemoryArtifactStore implements ArtifactStore {
  readonly mode: ArtifactStoreMode = "memory";
  private readonly rows = new Map<string, Artifact>();

  async createArtifact(input: CreateArtifactInput): Promise<ArtifactStoreResult<Artifact>> {
    const row = normalizeArtifactInput(input);
    return withArtifactStoreResult(async () => {
      this.rows.set(row.id, row);
      return row;
    });
  }

  async getArtifact(id: string): Promise<ArtifactStoreResult<Artifact | null>> {
    const key = validateArtifactId(id);
    return withArtifactStoreResult(async () => this.rows.get(key) ?? null);
  }

  async listArtifacts(filter: ListArtifactsFilter): Promise<ArtifactStoreResult<Artifact[]>> {
    const email = normalizeEmail(filter.email);
    return withArtifactStoreResult(async () =>
      [...this.rows.values()].filter((row) => row.email === email).sort(compareArtifactsNewestFirst),
    );
  }

  async deleteArtifact(id: string): Promise<ArtifactStoreResult<void>> {
    const key = validateArtifactId(id);
    return withArtifactStoreResult(async () => {
      this.rows.delete(key);
    });
  }
}

export { InvalidChatError };
