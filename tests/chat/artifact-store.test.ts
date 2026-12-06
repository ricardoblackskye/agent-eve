/**
 * #915 - the artifact store.
 *
 * The scope is the whole point: a Library is the FIRST surface that returns a user's own generated content,
 * so "one user's artifact is not listed for another" is proven here at the store, and again at the route.
 * The two error shapes are asserted too - malformed input THROWS, a handled failure returns `{ ok: false }`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  InMemoryArtifactStore,
  InvalidArtifactError,
  type ArtifactStore,
} from "../../agent/lib/chat/artifact-store";
import { InvalidChatError } from "../../agent/lib/chat/chat";
import { SqliteArtifactStore } from "../../agent/lib/chat/artifact-store-sqlite";
import {
  createArtifactStore,
  resetArtifactStoreForTests,
} from "../../agent/lib/chat/artifact-store-provider";

const OWNER = "owner@example.com";
const OTHER = "someone.else@example.com";

function imageInput(over: Record<string, unknown> = {}) {
  return {
    email: OWNER,
    sessionId: "session-1",
    kind: "image" as const,
    title: "A diagram",
    mime: "image/png",
    sizeBytes: 2048,
    storagePath: "owner/abc.png",
    ...over,
  };
}
function docInput(over: Record<string, unknown> = {}) {
  return {
    email: OWNER,
    sessionId: "session-1",
    kind: "doc" as const,
    title: "Release notes",
    mime: "text/markdown",
    sizeBytes: 120,
    content: "# Notes\n\nBody.",
    ...over,
  };
}

/** One contract, run against every adapter - so a behaviour in one and not another cannot ship. */
function runContract(label: string, make: () => ArtifactStore | Promise<ArtifactStore>) {
  describe(label, () => {
    let store: ArtifactStore;
    beforeEach(async () => {
      store = await make();
    });
    // Close before the temp dir is removed: on Windows an open database file cannot be deleted.
    afterEach(async () => {
      await store.close?.();
    });

    it("stores an image by key and a doc inline, and lists them newest first", async () => {
      const img = await store.createArtifact(imageInput({ now: "2026-12-06T10:00:00.000Z" }));
      const doc = await store.createArtifact(docInput({ now: "2026-12-06T11:00:00.000Z" }));
      expect(img.ok && img.value.storagePath).toBe("owner/abc.png");
      expect(img.ok && img.value.content).toBeNull();
      expect(doc.ok && doc.value.storagePath).toBeNull();
      expect(doc.ok && doc.value.content).toBe("# Notes\n\nBody.");

      const listed = await store.listArtifacts({ email: OWNER });
      expect(listed.ok && listed.value.map((a) => a.id)).toEqual(
        doc.ok && img.ok ? [doc.value.id, img.value.id] : [],
      );
    });

    it("normalises the owner so an artifact is found under any case", async () => {
      await store.createArtifact(imageInput({ email: "Owner@Example.COM" }));
      const listed = await store.listArtifacts({ email: "owner@example.com" });
      expect(listed.ok && listed.value).toHaveLength(1);
    });

    it("does not list one user's artifact for another", async () => {
      await store.createArtifact(imageInput());
      const listed = await store.listArtifacts({ email: OTHER });
      expect(listed.ok && listed.value).toEqual([]);
    });

    it("gets and deletes by id", async () => {
      const created = await store.createArtifact(docInput());
      const id = created.ok ? created.value.id : "";
      expect((await store.getArtifact(id)).ok).toBe(true);
      await store.deleteArtifact(id);
      const after = await store.getArtifact(id);
      expect(after.ok && after.value).toBeNull();
    });

    it("THROWS on a malformed owner, session or artifact id", async () => {
      await expect(store.createArtifact(docInput({ email: "not-an-email" }))).rejects.toThrow(
        InvalidChatError,
      );
      await expect(store.createArtifact(docInput({ sessionId: "  " }))).rejects.toThrow(
        InvalidChatError,
      );
      await expect(store.getArtifact("nope")).rejects.toThrow(InvalidArtifactError);
    });

    it("THROWS when an image carries inline content, or a doc carries a key", async () => {
      await expect(store.createArtifact(imageInput({ content: "x" }))).rejects.toThrow(
        InvalidArtifactError,
      );
      await expect(store.createArtifact(imageInput({ storagePath: "" }))).rejects.toThrow(
        InvalidArtifactError,
      );
      await expect(store.createArtifact(docInput({ content: "" }))).rejects.toThrow(
        InvalidArtifactError,
      );
      await expect(store.createArtifact(docInput({ storagePath: "a/b.md" }))).rejects.toThrow(
        InvalidArtifactError,
      );
    });
  });
}

runContract("#915 the in-memory artifact store", () => new InMemoryArtifactStore());

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "artifacts-"));
});
afterEach(() => {
  resetArtifactStoreForTests();
  rmSync(dir, { recursive: true, force: true });
});
runContract("#915 the sqlite artifact store", () => new SqliteArtifactStore({ path: join(dir, "a.sqlite") }));

describe("#915 the artifact store driver factory", () => {
  it("defaults to in-memory outside a deployed runtime, as one process-wide store", () => {
    expect(createArtifactStore({}).mode).toBe("memory");
    expect(createArtifactStore({})).toBe(createArtifactStore({}));
  });

  it("THROWS rather than defaulting to in-memory when deployed", () => {
    expect(() => createArtifactStore({ NODE_ENV: "production" })).toThrow(/must be set in a deployed runtime/);
  });

  it("requires a path for sqlite and a URL for postgres, and refuses sqlite when deployed", () => {
    expect(() => createArtifactStore({ DF_CHAT_DRIVER: "sqlite" })).toThrow(/requires DF_CHAT_DB_PATH/);
    expect(() => createArtifactStore({ DF_CHAT_DRIVER: "postgres" })).toThrow(/requires DF_CHAT_DATABASE_URL/);
    expect(() =>
      createArtifactStore({ NODE_ENV: "production", DF_CHAT_DRIVER: "sqlite", DF_CHAT_DB_PATH: "x.db" }),
    ).toThrow(/local-only/);
  });

  it("THROWS on an unknown driver instead of degrading silently", () => {
    expect(() => createArtifactStore({ DF_CHAT_DRIVER: "mysql-ish" })).toThrow(/Unknown DF_CHAT_DRIVER/);
  });
});
