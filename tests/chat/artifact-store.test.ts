/**
 * #915 - the artifact store, run locally against the in-memory and sqlite adapters (the postgres adapter
 * has its own gated suite). The contract itself lives in ./support/artifact-store-contract.ts.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InMemoryArtifactStore } from "../../agent/lib/chat/artifact-store";
import { SqliteArtifactStore } from "../../agent/lib/chat/artifact-store-sqlite";
import {
  createArtifactStore,
  resetArtifactStoreForTests,
} from "../../agent/lib/chat/artifact-store-provider";
import { runArtifactStoreContract } from "./support/artifact-store-contract";

runArtifactStoreContract("#915 the in-memory artifact store", async () => ({
  store: new InMemoryArtifactStore(),
  cleanup: () => undefined,
}));

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "artifacts-"));
});
afterEach(() => {
  resetArtifactStoreForTests();
  rmSync(dir, { recursive: true, force: true });
});

runArtifactStoreContract("#915 the sqlite artifact store", async () => {
  const store = new SqliteArtifactStore({ path: join(dir, "a.sqlite") });
  // Close before the temp dir is removed: on Windows an open database file cannot be deleted.
  return { store, cleanup: () => store.close() };
});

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

describe("#915 artifact input validation", () => {
  const store = new InMemoryArtifactStore();
  const base = {
    email: "a@b.co",
    sessionId: "s1",
    kind: "doc" as const,
    title: "t",
    mime: "text/plain",
    sizeBytes: 1,
    content: "x",
  };

  it("rejects a bad kind, an empty or over-long title, a bad mime, a bad size and over-long content", async () => {
    await expect(store.createArtifact({ ...base, kind: "video" as never })).rejects.toThrow(/kind/);
    await expect(store.createArtifact({ ...base, title: "   " })).rejects.toThrow(/title/);
    await expect(store.createArtifact({ ...base, title: "x".repeat(201) })).rejects.toThrow(/title/);
    await expect(store.createArtifact({ ...base, mime: "not-a-mime" })).rejects.toThrow(/mime/);
    await expect(store.createArtifact({ ...base, sizeBytes: -1 })).rejects.toThrow(/size/);
    await expect(store.createArtifact({ ...base, content: "x".repeat(200_001) })).rejects.toThrow(/content/);
  });
});
