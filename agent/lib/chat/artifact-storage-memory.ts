import {
  validateStorageKey,
  type ArtifactStorage,
  type ArtifactStorageResult,
} from "./artifact-storage";

/** In-memory object store: the local default, and the adapter every test that is not about a vendor runs against. */
export class MemoryArtifactStorage implements ArtifactStorage {
  readonly kind = "memory";
  private readonly objects = new Map<string, { bytes: Uint8Array; contentType: string }>();

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<ArtifactStorageResult<void>> {
    this.objects.set(validateStorageKey(key), { bytes: new Uint8Array(bytes), contentType });
    return { ok: true, value: undefined };
  }

  async signedUrl(key: string, expiresInSeconds: number): Promise<ArtifactStorageResult<string>> {
    const k = validateStorageKey(key);
    if (!Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
      return { ok: false, error: "expiresInSeconds must be a positive number" };
    }
    if (!this.objects.has(k)) return { ok: false, error: `no such object: ${k}` };
    // The `memory://` scheme makes it obvious the URL is local-only and must never be trusted in production.
    return { ok: true, value: `memory://artifacts/${k}?ttl=${Math.floor(expiresInSeconds)}` };
  }

  async remove(key: string): Promise<ArtifactStorageResult<void>> {
    this.objects.delete(validateStorageKey(key));
    return { ok: true, value: undefined };
  }

  async get(key: string): Promise<ArtifactStorageResult<Uint8Array>> {
    const k = validateStorageKey(key);
    const hit = this.objects.get(k);
    return hit
      ? { ok: true, value: new Uint8Array(hit.bytes) }
      : { ok: false, error: `no such object: ${k}` };
  }

  /** Test hook: how many objects are held, so a test can assert a delete really removed one. */
  get size(): number {
    return this.objects.size;
  }
}
