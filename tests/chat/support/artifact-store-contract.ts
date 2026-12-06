import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InvalidArtifactError, type ArtifactStore } from "../../../agent/lib/chat/artifact-store";
import { InvalidChatError } from "../../../agent/lib/chat/chat";

export interface ArtifactStoreHarness {
  store: ArtifactStore;
  cleanup: () => Promise<void> | void;
}

/**
 * The ArtifactStore contract, run against EVERY adapter.
 *
 * The scope is the whole point: the Library is the first surface that returns a user's own generated
 * content, so "one user's artifact is not listed for another" is asserted here for all of them. `unique()`
 * supplies a fresh owner and session per test, so none of these need a database reset.
 */
export function runArtifactStoreContract(
  label: string,
  make: () => Promise<ArtifactStoreHarness>,
  enabled = true,
  unique: () => string = () => Math.random().toString(36).slice(2, 10),
): void {
  (enabled ? describe : describe.skip)(label, () => {
    let store: ArtifactStore;
    let cleanup: () => Promise<void> | void;

    beforeEach(async () => {
      ({ store, cleanup } = await make());
    });
    afterEach(async () => {
      await cleanup();
    });

    const owner = () => `owner-${unique()}@example.com`;
    const session = () => `s-${unique()}`;

    it("stores an image by key and a doc inline, and lists them newest first", async () => {
      const email = owner();
      const image = await store.createArtifact({
        email,
        sessionId: session(),
        kind: "image",
        title: "A diagram",
        mime: "image/png",
        sizeBytes: 3,
        storagePath: `o/${unique()}.png`,
        now: "2026-12-06T10:00:00.000Z",
      });
      const doc = await store.createArtifact({
        email,
        sessionId: session(),
        kind: "doc",
        title: "Notes",
        mime: "text/markdown",
        sizeBytes: 5,
        content: "# Hi",
        now: "2026-12-06T11:00:00.000Z",
      });
      expect(image.ok && image.value.storagePath).toContain(".png");
      expect(image.ok && image.value.content).toBeNull();
      expect(doc.ok && doc.value.storagePath).toBeNull();
      expect(doc.ok && doc.value.content).toBe("# Hi");

      const listed = await store.listArtifacts({ email });
      expect(listed.ok && listed.value.map((a) => a.id)).toEqual(
        doc.ok && image.ok ? [doc.value.id, image.value.id] : [],
      );
    });

    it("normalises the owner, so an artifact is found under any case", async () => {
      const email = owner();
      await store.createArtifact({
        email: email.toUpperCase(),
        sessionId: session(),
        kind: "doc",
        title: "x",
        mime: "text/plain",
        sizeBytes: 1,
        content: "a",
      });
      const listed = await store.listArtifacts({ email });
      expect(listed.ok && listed.value).toHaveLength(1);
    });

    it("does not list one user's artifact for another", async () => {
      await store.createArtifact({
        email: owner(),
        sessionId: session(),
        kind: "doc",
        title: "x",
        mime: "text/plain",
        sizeBytes: 1,
        content: "a",
      });
      const listed = await store.listArtifacts({ email: owner() });
      expect(listed.ok && listed.value).toEqual([]);
    });

    it("gets and deletes by id", async () => {
      const created = await store.createArtifact({
        email: owner(),
        sessionId: session(),
        kind: "doc",
        title: "x",
        mime: "text/plain",
        sizeBytes: 1,
        content: "a",
      });
      const id = created.ok ? created.value.id : "";
      expect((await store.getArtifact(id)).ok).toBe(true);
      await store.deleteArtifact(id);
      const after = await store.getArtifact(id);
      expect(after.ok && after.value).toBeNull();
    });

    it("THROWS on a malformed owner, session or artifact id", async () => {
      const base = { sessionId: session(), kind: "doc" as const, title: "x", mime: "text/plain", sizeBytes: 1, content: "a" };
      await expect(store.createArtifact({ ...base, email: "not-an-email" })).rejects.toThrow(InvalidChatError);
      await expect(store.createArtifact({ ...base, email: owner(), sessionId: "  " })).rejects.toThrow(InvalidChatError);
      await expect(store.getArtifact("nope")).rejects.toThrow(InvalidArtifactError);
    });

    it("THROWS when an image carries content, or a doc carries a key", async () => {
      const base = { email: owner(), sessionId: session(), title: "x" };
      await expect(
        store.createArtifact({ ...base, kind: "image", mime: "image/png", sizeBytes: 1, storagePath: "a/b.png", content: "x" }),
      ).rejects.toThrow(InvalidArtifactError);
      await expect(
        store.createArtifact({ ...base, kind: "doc", mime: "text/plain", sizeBytes: 1, content: "a", storagePath: "a/b.md" }),
      ).rejects.toThrow(InvalidArtifactError);
    });
  });
}
