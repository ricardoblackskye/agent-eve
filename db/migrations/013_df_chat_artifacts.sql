-- Eve chat artifacts - the Library (#915, #912 R2)
-- Provider-neutral PostgreSQL (Supabase). Standard SQL only; no vendor SDK.
--
-- An artifact is a document or an image an agent SURFACED to the user in a chat. This table is the INDEX:
-- it carries the ownership, the metadata the Library lists, and - for a document - the text itself. An
-- IMAGE's bytes live in the object store and `storage_path` holds the key, so no binary is ever stored here.
--
-- The scope is the `email` column and nothing else: the Library belongs to the signed-in USER, not to a
-- tenant or a repo. Every read filters by it.
--
-- RLS is enabled with no public policies: access is server-side only, and there is no browser-to-Postgres
-- path. A server-side role (service role / table owner) still bypasses RLS. The runtime adapter also creates
-- this table on first use; this migration is the source-controlled shape for an existing database.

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

-- The Library's one query: one owner's artifacts, newest first. The (created_at, id) pair matches the ORDER BY.
CREATE INDEX IF NOT EXISTS df_chat_artifacts_owner_idx
  ON df_chat_artifacts (email, created_at DESC, id DESC);

ALTER TABLE df_chat_artifacts ENABLE ROW LEVEL SECURITY;
