/**
 * Eve chat - the artifact storage seam (#915, #912 R2).
 *
 * Images and documents produced in a chat are large binaries, so the BYTES live in an object store and
 * Postgres holds only the key. This interface is the CANONICAL shape every adapter implements, so the
 * vendor never leaks past it: moving off Supabase is a new adapter plus one line in the provider, with no
 * change to the store, the routes or the view.
 *
 * Two error shapes, as every store in this repo has:
 * - a malformed KEY THROWS (ArtifactKeyError) - a programmer defect, and loud;
 * - a handled but unsuccessful call returns { ok: false, error } - including a vendor outage, so an object
 *   store failure cannot surface as a rejected promise.
 */

export type ArtifactStorageResult<T> = { ok: true; value: T } | { ok: false; error: string };

export class ArtifactKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtifactKeyError";
  }
}

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** Reject a key that could escape its prefix or address an adjacent object. */
export function validateStorageKey(key: string): string {
  const trimmed = (key ?? "").trim();
  if (trimmed === "") throw new ArtifactKeyError("storage key is empty");
  if (!SAFE_KEY.test(trimmed) || trimmed.includes("..")) {
    throw new ArtifactKeyError(`unsafe storage key: ${JSON.stringify(key)}`);
  }
  return trimmed;
}

export interface ArtifactStorage {
  /** The adapter's own name - `memory`, `supabase` - recorded so a row can say where its bytes live. */
  readonly kind: string;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<ArtifactStorageResult<void>>;
  /** A TIME-LIMITED URL. Never a public one: an artifact belongs to one user. */
  signedUrl(key: string, expiresInSeconds: number): Promise<ArtifactStorageResult<string>>;
  remove(key: string): Promise<ArtifactStorageResult<void>>;
  /** Read the bytes back. Optional - a production adapter may serve only by signed URL. */
  get?(key: string): Promise<ArtifactStorageResult<Uint8Array>>;
}
