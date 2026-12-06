import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InvalidChatError, UNTITLED_CHAT_TITLE } from "../../../agent/lib/chat/chat";
import type { ChatStore } from "../../../agent/lib/chat/chat-store";

export interface ChatStoreHarness {
  store: ChatStore;
  cleanup: () => Promise<void> | void;
}

/**
 * The ChatStore contract, run against EVERY adapter.
 *
 * The adapters are separate implementations of one interface, so a behaviour that holds in the in-memory
 * store but not in Postgres is a production bug rather than a test detail - production runs Postgres. One
 * suite against all of them is what stops them drifting apart.
 *
 * `unique()` supplies a fresh token per test so two tests never share an owner or a session, which is why
 * none of these need a database reset.
 */
export function describeChatStoreContract(
  label: string,
  make: () => Promise<ChatStoreHarness>,
  unique: () => string,
  enabled = true,
): void {
  (enabled ? describe : describe.skip)(label, () => {
    const AT = "2026-12-06T12:00:00.000Z";
    let store: ChatStore;
    let cleanup: () => Promise<void> | void;

    beforeEach(async () => {
      ({ store, cleanup } = await make());
    });
    afterEach(async () => {
      await cleanup();
    });

    const owner = () => `owner-${unique()}@example.com`;

    it("creates a chat with a normalised owner, the session handle and a placeholder title", async () => {
      const email = `Owner-${unique()}@Example.COM`;
      const created = await store.createChat({ email, sessionId: `s-${unique()}`, now: AT });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      expect(created.value.email).toBe(email.toLowerCase());
      expect(created.value.title).toBe(UNTITLED_CHAT_TITLE);
      expect(created.value.createdAt).toBe(AT);
      expect(created.value.updatedAt).toBe(AT);
      expect(created.value.id).toBeTruthy();
    });

    // Malformed KEY input THROWS rather than returning ok:false - the same in every adapter, because the
    // values are validated at the request boundary and reaching here with one is a programming error.
    it("rejects a malformed owner rather than storing it", async () => {
      await expect(
        store.createChat({ email: "not-an-email", sessionId: `s-${unique()}` }),
      ).rejects.toThrow(InvalidChatError);
    });

    it("rejects a malformed session id", async () => {
      await expect(store.createChat({ email: owner(), sessionId: "   " })).rejects.toThrow(
        InvalidChatError,
      );
    });

    it("cannot record the SAME session twice - the unique index holds in every adapter", async () => {
      const email = owner();
      const sessionId = `s-${unique()}`;
      const first = await store.createChat({ email, sessionId });
      expect(first.ok).toBe(true);
      const second = await store.createChat({ email, sessionId });
      expect(second.ok).toBe(false);
      const found = await store.findBySession(email, sessionId);
      expect(found.ok).toBe(true);
      if (!found.ok || !first.ok) return;
      expect(found.value?.id).toBe(first.value.id);
      const list = await store.listChats({ email });
      if (!list.ok) return;
      expect(list.value.filter((c) => c.sessionId === sessionId)).toHaveLength(1);
    });

    it("findBySession is scoped to the owner and is null (not an error) when absent", async () => {
      const email = owner();
      const sessionId = `s-${unique()}`;
      const created = await store.createChat({ email, sessionId });
      if (!created.ok) return;
      const mine = await store.findBySession(email, sessionId);
      expect(mine.ok).toBe(true);
      if (mine.ok) expect(mine.value?.id).toBe(created.value.id);
      expect(await store.findBySession(`other-${unique()}@example.com`, sessionId)).toEqual({ ok: true, value: null });
      expect(await store.findBySession(email, `s-${unique()}`)).toEqual({ ok: true, value: null });
    });

    it("getChat returns the chat, null for an unknown id, and refuses a malformed id", async () => {
      const created = await store.createChat({ email: owner(), sessionId: `s-${unique()}` });
      if (!created.ok) return;
      const got = await store.getChat(created.value.id);
      expect(got.ok).toBe(true);
      if (got.ok) expect(got.value?.id).toBe(created.value.id);
      expect(await store.getChat("00000000-0000-4000-8000-000000000000")).toEqual({ ok: true, value: null });
      await expect(store.getChat("  ")).rejects.toThrow(InvalidChatError);
    });

    it("lists one owner's chats and nobody else's", async () => {
      const mine = owner();
      const theirs = owner();
      await store.createChat({ email: mine, sessionId: `s-${unique()}` });
      await store.createChat({ email: theirs, sessionId: `s-${unique()}` });
      const listed = await store.listChats({ email: mine });
      expect(listed.ok).toBe(true);
      if (!listed.ok) return;
      expect(listed.value.length).toBeGreaterThan(0);
      expect(listed.value.every((c) => c.email === mine)).toBe(true);
    });

    it("returns the newest first, and touchChat moves a chat to the front", async () => {
      const email = owner();
      const first = await store.createChat({ email, sessionId: `s-${unique()}`, now: "2026-12-01T00:00:00.000Z" });
      const second = await store.createChat({ email, sessionId: `s-${unique()}`, now: "2026-12-02T00:00:00.000Z" });
      if (!first.ok || !second.ok) return;
      const listed = await store.listChats({ email });
      if (!listed.ok) return;
      expect(listed.value[0].id).toBe(second.value.id);
      const touched = await store.touchChat(first.value.id, "2026-12-03T00:00:00.000Z");
      expect(touched.ok).toBe(true);
      if (!touched.ok) return;
      expect(touched.value.updatedAt).toBe("2026-12-03T00:00:00.000Z");
      const after = await store.listChats({ email });
      if (!after.ok) return;
      expect(after.value[0].id).toBe(first.value.id);
    });

    it("renames a chat, and refuses an unknown id", async () => {
      const created = await store.createChat({ email: owner(), sessionId: `s-${unique()}` });
      if (!created.ok) return;
      const renamed = await store.renameChat(created.value.id, "Are you alive");
      expect(renamed.ok).toBe(true);
      if (renamed.ok) expect(renamed.value.title).toBe("Are you alive");
      expect((await store.renameChat("00000000-0000-4000-8000-000000000000", "x")).ok).toBe(false);
    });

    it("REPO SCOPING REFINES VISIBILITY: a chat with no repo stays visible to its owner", async () => {
      const email = owner();
      const noRepo = await store.createChat({ email, sessionId: `s-${unique()}` });
      const scoped = await store.createChat({ email, sessionId: `s-${unique()}`, repoSlug: "owner/repo" });
      if (!noRepo.ok || !scoped.ok) return;
      const listed = await store.listChats({ email, repoSlugs: ["owner/repo"] });
      if (!listed.ok) return;
      expect(listed.value.map((c) => c.id).sort()).toEqual([noRepo.value.id, scoped.value.id].sort());
    });

    it("an EMPTY repo list is not 'unscoped': it hides repo-scoped chats, and never leaks another repo's", async () => {
      const email = owner();
      const noRepo = await store.createChat({ email, sessionId: `s-${unique()}` });
      const hidden = await store.createChat({ email, sessionId: `s-${unique()}`, repoSlug: "someone/else" });
      if (!noRepo.ok || !hidden.ok) return;
      const none = await store.listChats({ email, repoSlugs: [] });
      expect(none.ok).toBe(true);
      if (!none.ok) return;
      expect(none.value.map((c) => c.id)).not.toContain(hidden.value.id);
      expect(none.value.map((c) => c.id)).toContain(noRepo.value.id);
      const visible = await store.listChats({ email, repoSlugs: ["owner/repo"] });
      if (!visible.ok) return;
      expect(visible.value.map((c) => c.id)).not.toContain(hidden.value.id);
    });

    it("filters by tenant", async () => {
      const email = owner();
      const t1 = await store.createChat({ email, tenantId: "t1", sessionId: `s-${unique()}` });
      if (!t1.ok) return;
      await store.createChat({ email, tenantId: "t2", sessionId: `s-${unique()}` });
      const listed = await store.listChats({ email, tenantId: "t1" });
      if (!listed.ok) return;
      expect(listed.value.map((c) => c.id)).toEqual([t1.value.id]);
    });
  });
}
