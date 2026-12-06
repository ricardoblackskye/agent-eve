import {
  validateStorageKey,
  type ArtifactStorage,
  type ArtifactStorageResult,
} from "./artifact-storage";

export interface SupabaseStorageOptions {
  /** https://<project>.supabase.co - the project URL, not the Postgres connection string. */
  url: string;
  serviceRoleKey: string;
  bucket: string;
  /** Injectable so a test can assert the requests without a network. */
  fetchImpl?: typeof fetch;
}

/**
 * Supabase Storage adapter (#915). The ONLY module that knows Supabase exists.
 *
 * It speaks the Storage REST API over plain `fetch`, so no vendor SDK is added and a swap to another
 * object store replaces THIS FILE plus one provider line - nothing else.
 */
export class SupabaseArtifactStorage implements ArtifactStorage {
  readonly kind = "supabase";

  constructor(private readonly options: SupabaseStorageOptions) {}

  private base(): string {
    return this.options.url.replace(/\/+$/, "");
  }

  private endpoint(path: string): string {
    return `${this.base()}/storage/v1/${path}`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      authorization: `Bearer ${this.options.serviceRoleKey}`,
      apikey: this.options.serviceRoleKey,
      ...extra,
    };
  }

  private request(): typeof fetch {
    return this.options.fetchImpl ?? fetch;
  }

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<ArtifactStorageResult<void>> {
    const k = validateStorageKey(key);
    try {
      const res = await this.request()(this.endpoint(`object/${this.options.bucket}/${k}`), {
        method: "POST",
        headers: this.headers({ "content-type": contentType, "x-upsert": "true" }),
        // Uint8Array is a valid fetch body; the DOM lib types are narrower than the spec, so narrow it here.
        body: bytes as unknown as BodyInit,
      });
      if (!res.ok) return { ok: false, error: `storage put failed (${res.status})` };
      return { ok: true, value: undefined };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "storage put failed" };
    }
  }

  async signedUrl(key: string, expiresInSeconds: number): Promise<ArtifactStorageResult<string>> {
    const k = validateStorageKey(key);
    if (!Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
      return { ok: false, error: "expiresInSeconds must be a positive number" };
    }
    try {
      const res = await this.request()(this.endpoint(`object/sign/${this.options.bucket}/${k}`), {
        method: "POST",
        headers: this.headers({ "content-type": "application/json" }),
        body: JSON.stringify({ expiresIn: Math.floor(expiresInSeconds) }),
      });
      if (!res.ok) return { ok: false, error: `sign failed (${res.status})` };
      const body = (await res.json()) as { signedURL?: string };
      if (!body.signedURL) return { ok: false, error: "sign returned no URL" };
      // The API returns a path relative to /storage/v1; join it so callers get an absolute, usable URL.
      return { ok: true, value: `${this.base()}/storage/v1${body.signedURL}` };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "sign failed" };
    }
  }

  async remove(key: string): Promise<ArtifactStorageResult<void>> {
    const k = validateStorageKey(key);
    try {
      const res = await this.request()(this.endpoint(`object/${this.options.bucket}/${k}`), {
        method: "DELETE",
        headers: this.headers(),
      });
      // A missing object is already the desired end state, so 404 is success rather than an error.
      if (!res.ok && res.status !== 404) return { ok: false, error: `remove failed (${res.status})` };
      return { ok: true, value: undefined };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "remove failed" };
    }
  }
}
