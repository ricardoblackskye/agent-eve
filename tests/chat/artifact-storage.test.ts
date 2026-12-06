/**
 * #915 - the artifact storage seam.
 *
 * Two things matter here. First, a malformed KEY is a loud programmer error while a vendor failure is a
 * handled { ok: false }: the same two error shapes every store in this repo has. Second, the vendor must
 * not leak - the provider picks an adapter from one variable, fails CLOSED when deployed, and a swap to
 * another object store is a new adapter and nothing else.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArtifactKeyError, validateStorageKey } from "../../agent/lib/chat/artifact-storage";
import { MemoryArtifactStorage } from "../../agent/lib/chat/artifact-storage-memory";
import { SupabaseArtifactStorage } from "../../agent/lib/chat/artifact-storage-supabase";
import {
  createArtifactStorage,
  resetArtifactStorageForTests,
} from "../../agent/lib/chat/artifact-storage-provider";

afterEach(() => {
  resetArtifactStorageForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("#915 the storage key guards its bucket prefix", () => {
  it("accepts a normal key and rejects the shapes that could escape", () => {
    expect(validateStorageKey("user/abc/def.png")).toBe("user/abc/def.png");
    for (const bad of ["", "   ", "../secret", "a/../b", "/abs", "a b", "a?b"]) {
      expect(() => validateStorageKey(bad)).toThrow(ArtifactKeyError);
    }
  });
});

describe("#915 the in-memory adapter (the local default)", () => {
  it("round-trips bytes and hands them back", async () => {
    const store = new MemoryArtifactStorage();
    const bytes = new Uint8Array([1, 2, 3]);
    expect(await store.put("u/a.png", bytes, "image/png")).toEqual({ ok: true, value: undefined });

    const got = await store.get!("u/a.png");
    expect(got.ok && Array.from(got.value)).toEqual([1, 2, 3]);
  });

  it("returns a time-limited URL only for an object it holds", async () => {
    const store = new MemoryArtifactStorage();
    await store.put("u/a.png", new Uint8Array([1]), "image/png");
    const signed = await store.signedUrl("u/a.png", 60);
    expect(signed.ok && signed.value).toBe("memory://artifacts/u/a.png?ttl=60");

    expect((await store.signedUrl("u/missing.png", 60)).ok).toBe(false);
    expect((await store.signedUrl("u/a.png", 0)).ok).toBe(false);
  });

  it("removes an object so a later read misses", async () => {
    const store = new MemoryArtifactStorage();
    await store.put("u/a.png", new Uint8Array([1]), "image/png");
    await store.remove("u/a.png");
    expect(store.size).toBe(0);
    expect((await store.get!("u/a.png")).ok).toBe(false);
  });
});

describe("#915 the provider swaps vendors behind one variable", () => {
  it("defaults to in-memory outside a deployed runtime, as ONE process-wide store", () => {
    expect(createArtifactStorage({}).kind).toBe("memory");
    expect(createArtifactStorage({})).toBe(createArtifactStorage({}));
  });

  it("THROWS rather than defaulting to in-memory when deployed", () => {
    expect(() => createArtifactStorage({ NODE_ENV: "production" })).toThrow(/must be set in a deployed runtime/);
  });

  it("requires the Supabase url, key and bucket together", () => {
    const env = { DF_CHAT_ARTIFACT_DRIVER: "supabase" };
    expect(() => createArtifactStorage(env)).toThrow(/requires DF_SUPABASE_URL/);
    expect(() =>
      createArtifactStorage({ ...env, DF_SUPABASE_URL: "https://x.supabase.co" }),
    ).toThrow(/requires DF_SUPABASE_URL/);
  });

  it("selects the Supabase adapter when it is configured", () => {
    const store = createArtifactStorage({
      DF_CHAT_ARTIFACT_DRIVER: "supabase",
      DF_SUPABASE_URL: "https://proj.supabase.co",
      DF_SUPABASE_SERVICE_ROLE_KEY: "key",
      DF_CHAT_ARTIFACT_BUCKET: "artifacts",
    });
    expect(store.kind).toBe("supabase");
  });

  it("THROWS on an unknown driver instead of degrading silently", () => {
    expect(() => createArtifactStorage({ DF_CHAT_ARTIFACT_DRIVER: "s3-ish" })).toThrow(/Unknown DF_CHAT_ARTIFACT_DRIVER/);
  });
});

describe("#915 the Supabase adapter speaks the Storage REST API", () => {
  const make = () =>
    new SupabaseArtifactStorage({
      url: "https://proj.supabase.co/",
      serviceRoleKey: "service-key",
      bucket: "artifacts",
    });

  it("uploads to the bucket and reports a failure rather than throwing", async () => {
    // Typed params: an untyped vi.fn() types mock.calls as the EMPTY tuple, so indexing a call is a TS error.
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200 }));
    const store = new SupabaseArtifactStorage({
      url: "https://proj.supabase.co",
      serviceRoleKey: "k",
      bucket: "artifacts",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await store.put("u/a.png", new Uint8Array([1]), "image/png");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://proj.supabase.co/storage/v1/object/artifacts/u/a.png");
    expect(init?.method).toBe("POST");
  });

  it("joins the relative signed URL into an absolute one", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => ({ signedURL: "/object/sign/artifacts/u/a.png?token=abc" }),
    }));
    const store = new SupabaseArtifactStorage({
      url: "https://proj.supabase.co",
      serviceRoleKey: "k",
      bucket: "artifacts",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    const signed = await store.signedUrl("u/a.png", 60);
    expect(signed.ok && signed.value).toBe(
      "https://proj.supabase.co/storage/v1/object/sign/artifacts/u/a.png?token=abc",
    );
  });

  it("treats a failed put as a handled error, not a rejected promise", async () => {
    const store = new SupabaseArtifactStorage({
      url: "https://proj.supabase.co",
      serviceRoleKey: "k",
      bucket: "artifacts",
      fetchImpl: (async () => ({ ok: false, status: 500 })) as unknown as typeof fetch,
    });
    const res = await store.put("u/a.png", new Uint8Array([1]), "image/png");
    expect(res.ok).toBe(false);
    void make;
  });
});

describe("#915 the Supabase adapter's remaining paths", () => {
  const withFetch = (impl: typeof fetch) =>
    new SupabaseArtifactStorage({
      url: "https://proj.supabase.co/",
      serviceRoleKey: "k",
      bucket: "artifacts",
      fetchImpl: impl,
    });

  it("removes an object, treating a 404 as already-gone and a real failure as an error", async () => {
    const status = (code: number) =>
      withFetch((async (_url: string, _init?: RequestInit) => ({ ok: code < 400, status: code })) as unknown as typeof fetch);
    expect((await status(200).remove("u/a.png")).ok).toBe(true);
    // A missing object is already the desired end state.
    expect((await status(404).remove("u/a.png")).ok).toBe(true);
    expect((await status(500).remove("u/a.png")).ok).toBe(false);
  });

  it("turns a transport throw into a handled error on every call", async () => {
    const boom = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const store = withFetch(boom);
    expect((await store.put("u/a.png", new Uint8Array([1]), "image/png")).ok).toBe(false);
    expect((await store.signedUrl("u/a.png", 60)).ok).toBe(false);
    expect((await store.remove("u/a.png")).ok).toBe(false);
  });

  it("rejects a non-positive ttl before it calls out", async () => {
    const store = withFetch((async () => ({ ok: true, status: 200 })) as unknown as typeof fetch);
    expect((await store.signedUrl("u/a.png", 0)).ok).toBe(false);
  });

  it("reports a sign that returns no URL", async () => {
    const store = withFetch((async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
    })) as unknown as typeof fetch);
    expect((await store.signedUrl("u/a.png", 60)).ok).toBe(false);
  });
});
