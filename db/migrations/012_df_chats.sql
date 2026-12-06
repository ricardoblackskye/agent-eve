-- Eve chat persistence (#912 R1)
-- Provider-neutral PostgreSQL (Supabase). Standard SQL only; no vendor SDK.
--
-- A chat is the *index* of an eve session: the framework persists the session itself but exposes no way
-- to list one, so this table is what makes "previous chats" answerable. It also carries the ownership used
-- to scope a list and the resume handle (`session_id`).
--
-- tenant_id and repo_slug are COPIED at creation rather than joined at read time: a membership's tenant can
-- change, and a chat that silently moved between tenants would be a data-leak shape. Reads are still scoped
-- by the CURRENT membership (membership-store + tenant-store), so a revoked user sees nothing.
--
-- deleted_at is the soft-delete marker. Every read filters it, so the later delete action is a UI and
-- endpoint change rather than a migration of live data.
--
-- RLS is enabled with no public policies: access is server-side only, and there is no browser-to-Postgres
-- path. A server-side role (service role / table owner) still bypasses RLS. The runtime adapter also creates
-- this table on first use; this migration is the source-controlled shape for an existing database.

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

-- One live chat per (owner, session): recording a session is idempotent, and the database enforces it so a
-- code path that forgets the lookup cannot create a duplicate.
--
-- Existing duplicates MUST be collapsed first: a unique index cannot be created on data that already violates
-- it, and the failure takes the whole table offline for the runtime adapter. Keep the oldest row per pair.
DELETE FROM df_chats WHERE deleted_at IS NULL AND EXISTS (
  SELECT 1 FROM df_chats k
   WHERE k.deleted_at IS NULL AND k.email = df_chats.email
     AND k.session_id = df_chats.session_id AND k.id < df_chats.id
);
-- Live rows only: a soft-deleted chat must not block a new one for the same session.
CREATE UNIQUE INDEX IF NOT EXISTS df_chats_session_idx
  ON df_chats (email, session_id) WHERE deleted_at IS NULL;

ALTER TABLE IF EXISTS df_chats ENABLE ROW LEVEL SECURITY;
