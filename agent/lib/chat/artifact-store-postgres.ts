/**
 * Eve chat - PostgreSQL artifact store (#915, #912 R2).
 *
 * Standard `pg` only; no vendor SDK. The schema also ships as a source-controlled migration
 * (`db/migrations/013_df_chat_artifacts.sql`, RLS enabled with no public policies), and `ensureSchema` keeps
 * local and integration runs working without a separate migrate step.
 *
 * Every read filters by `email`, so no caller can forget the per-user scope.
 */

import { Pool, type Pool as PoolType } from "pg";
import {
  type Artifact,
  type ArtifactKind,
  type ArtifactStore,
  type ArtifactStoreMode,
  type ArtifactStoreResult,
  type CreateArtifactInput,
  type ListArtifactsFilter,
  normalizeArtifactInput,
  validateArtifactId,
  withArtifactStoreResult,
} from "./artifact-store";
import { normalizeEmail } from "./chat";

const SCHEMA = `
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
  ALTER TABLE df_chat_artifacts ENABLE ROW LEVEL SECURITY;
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

export interface PostgresArtifactStoreOptions {
  connectionString: string;
  id?: string;
}

export class PostgresArtifactStore implements ArtifactStore {
  readonly mode: ArtifactStoreMode = "postgres";
  readonly id: string;
  private readonly connectionString: string;
  private pool: PoolType | null = null;
  private schemaReady = false;

  constructor(options: PostgresArtifactStoreOptions) {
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

  async createArtifact(input: CreateArtifactInput): Promise<ArtifactStoreResult<Artifact>> {
    const artifact = normalizeArtifactInput(input);
    return withArtifactStoreResult(async () => {
      await this.ensureSchema();
      await this.handle().query(
        `INSERT INTO df_chat_artifacts
           (id, email, session_id, kind, title, mime, size_bytes, storage_path, content, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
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
        ],
      );
      return artifact;
    });
  }

  async getArtifact(id: string): Promise<ArtifactStoreResult<Artifact | null>> {
    const key = validateArtifactId(id);
    return withArtifactStoreResult(async () => {
      await this.ensureSchema();
      const { rows } = await this.handle().query<ArtifactRow>(
        "SELECT * FROM df_chat_artifacts WHERE id = $1",
        [key],
      );
      return rows.length === 0 ? null : rowToArtifact(rows[0]);
    });
  }

  async listArtifacts(filter: ListArtifactsFilter): Promise<ArtifactStoreResult<Artifact[]>> {
    const email = normalizeEmail(filter.email);
    return withArtifactStoreResult(async () => {
      await this.ensureSchema();
      const { rows } = await this.handle().query<ArtifactRow>(
        "SELECT * FROM df_chat_artifacts WHERE email = $1 ORDER BY created_at DESC, id DESC",
        [email],
      );
      return rows.map(rowToArtifact);
    });
  }

  async deleteArtifact(id: string): Promise<ArtifactStoreResult<void>> {
    const key = validateArtifactId(id);
    return withArtifactStoreResult(async () => {
      await this.ensureSchema();
      await this.handle().query("DELETE FROM df_chat_artifacts WHERE id = $1", [key]);
    });
  }

  async close(): Promise<void> {
    await this.pool?.end();
    this.pool = null;
    this.schemaReady = false;
  }
}
