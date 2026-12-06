/**
 * Eve chat - local SQLite artifact store (#915, #912 R2).
 *
 * File-backed adapter for local development, so the Library works on a developer's machine with no server.
 * Local-only: the driver factory refuses it in a deployed runtime. Validation happens OUTSIDE the wrapped
 * driver call, so malformed input still throws while a database failure becomes `{ ok: false }`.
 */

import { DatabaseSync } from "node:sqlite";
import {
  type Artifact,
  type ArtifactKind,
  type ArtifactStore,
  type ArtifactStoreMode,
  type ArtifactStoreResult,
  type CreateArtifactInput,
  type ListArtifactsFilter,
  compareArtifactsNewestFirst,
  normalizeArtifactInput,
  validateArtifactId,
  withArtifactStoreResult,
} from "./artifact-store";
import { normalizeEmail } from "./chat";

const SQLITE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS df_chat_artifacts (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    session_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    mime TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_path TEXT,
    content TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS df_chat_artifacts_owner_idx
    ON df_chat_artifacts (email, created_at DESC, id DESC);
`;

interface ArtifactRow {
  id: string;
  email: string;
  session_id: string;
  kind: string;
  title: string;
  mime: string;
  size_bytes: number;
  storage_path: string | null;
  content: string | null;
  created_at: string;
}

function rowToArtifact(row: ArtifactRow): Artifact {
  return {
    id: row.id,
    email: row.email,
    sessionId: row.session_id,
    kind: row.kind as ArtifactKind,
    title: row.title,
    mime: row.mime,
    sizeBytes: row.size_bytes,
    storagePath: row.storage_path,
    content: row.content,
    createdAt: row.created_at,
  };
}

export interface SqliteArtifactStoreOptions {
  path: string;
  id?: string;
}

export class SqliteArtifactStore implements ArtifactStore {
  readonly mode: ArtifactStoreMode = "sqlite";
  readonly id: string;
  private readonly path: string;
  private db: DatabaseSync | null = null;
  private openError: string | undefined;

  constructor(options: SqliteArtifactStoreOptions) {
    this.path = options.path;
    this.id = options.id ?? "sqlite";
  }

  /** Opened LAZILY: an unreachable path must surface as `ok: false` on the call, not kill the import. */
  private handle(): DatabaseSync {
    if (this.db) return this.db;
    if (this.openError) throw new Error(this.openError);
    try {
      const db = new DatabaseSync(this.path);
      db.exec(SQLITE_SCHEMA);
      this.db = db;
      return db;
    } catch (error) {
      this.openError = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  async createArtifact(input: CreateArtifactInput): Promise<ArtifactStoreResult<Artifact>> {
    const artifact = normalizeArtifactInput(input);
    return withArtifactStoreResult(async () => {
      this.handle()
        .prepare(
          `INSERT INTO df_chat_artifacts
             (id, email, session_id, kind, title, mime, size_bytes, storage_path, content, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          artifact.id,
          artifact.email,
          artifact.sessionId,
          artifact.kind,
          artifact.title,
          artifact.mime,
          artifact.sizeBytes,
          artifact.storagePath,
          artifact.content,
          artifact.createdAt,
        );
      return artifact;
    });
  }

  async getArtifact(id: string): Promise<ArtifactStoreResult<Artifact | null>> {
    const key = validateArtifactId(id);
    return withArtifactStoreResult(async () => {
      const row = this.handle()
        .prepare("SELECT * FROM df_chat_artifacts WHERE id = ?")
        .get(key) as ArtifactRow | undefined;
      return row === undefined ? null : rowToArtifact(row);
    });
  }

  async listArtifacts(filter: ListArtifactsFilter): Promise<ArtifactStoreResult<Artifact[]>> {
    const email = normalizeEmail(filter.email);
    return withArtifactStoreResult(async () => {
      const rows = this.handle()
        .prepare(
          "SELECT * FROM df_chat_artifacts WHERE email = ? ORDER BY created_at DESC, id DESC",
        )
        .all(email) as unknown as ArtifactRow[];
      return rows.map(rowToArtifact).sort(compareArtifactsNewestFirst);
    });
  }

  async deleteArtifact(id: string): Promise<ArtifactStoreResult<void>> {
    const key = validateArtifactId(id);
    return withArtifactStoreResult(async () => {
      this.handle().prepare("DELETE FROM df_chat_artifacts WHERE id = ?").run(key);
    });
  }

  /** Close the handle. Needed on Windows, where an open file cannot be removed. */
  async close(): Promise<void> {
    this.db?.close();
    this.db = null;
  }
}
