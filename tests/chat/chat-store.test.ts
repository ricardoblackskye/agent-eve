/**
 * #912 R1 — the chat store and repo entitlement.
 *
 * The assertions that matter are the scoping ones. A chat list is the first surface in this app that
 * returns another person's content, so "empty entitlement" and "unrestricted" must never collapse into
 * each other, and a chat for a repo the viewer cannot see must not be RETURNED — hiding it in the UI is
 * not access control.
 */
import { describe, expect, it } from "vitest";
import {
  CHAT_TITLE_MAX_LENGTH,
  type Chat,
  InvalidChatError,
  UNTITLED_CHAT_TITLE,
  newChatId,
  normalizeEmail,
  normalizeRepoSlug,
  validateChatTitle,
  validateSessionId,
} from "../../agent/lib/chat/chat";
import {
  InMemoryChatStore,
  chatMatchesFilter,
  isChatLive,
} from "../../agent/lib/chat/chat-store";
import { reposVisibleTo, viewerCanSeeRepo } from "../../agent/lib/chat/repo-access";

const AT = "2026-12-06T12:00:00.000Z";

async function store(): Promise<InMemoryChatStore> {
  return new InMemoryChatStore();
}

describe("#912 the chat store keeps the tenant-store contract", () => {
  it("creates a chat with the owner, session handle and a placeholder title", async () => {
    const s = await store();
    const created = await s.createChat({
      email: "Cuillinguy@Gmail.com",
      tenantId: "t1",
      repoSlug: "Owner/Repo",
      sessionId: "session-abc",
      now: AT,
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.email).toBe("cuillinguy@gmail.com");
    expect(created.value.repoSlug).toBe("owner/repo");
    expect(created.value.title).toBe(UNTITLED_CHAT_TITLE);
    expect(created.value.sessionId).toBe("session-abc");
  });

  it("THROWS on invalid input rather than returning a failure", async () => {
    const s = await store();
    await expect(s.createChat({ email: "not-an-email", sessionId: "x" })).rejects.toThrow(
      InvalidChatError,
    );
    await expect(s.createChat({ email: "a@b.co", sessionId: "" })).rejects.toThrow(
      InvalidChatError,
    );
    await expect(
      s.createChat({ email: "a@b.co", sessionId: "x", title: "   " }),
    ).rejects.toThrow(InvalidChatError);
    await expect(
      s.createChat({ email: "a@b.co", sessionId: "x", title: "y".repeat(CHAT_TITLE_MAX_LENGTH + 1) }),
    ).rejects.toThrow(InvalidChatError);
    await expect(s.getChat("not-a-uuid")).rejects.toThrow(InvalidChatError);
  });

  it("distinguishes 'no such chat' from a store failure", async () => {
    const s = await store();
    // Not found is NOT an error, so "no such chat" cannot be confused with "cannot read the store".
    expect(await s.getChat(newChatId())).toEqual({ ok: true, value: null });
  });

  it("lists newest activity first", async () => {
    const s = await store();
    const older = await s.createChat({ email: "a@b.co", sessionId: "s1", now: "2026-01-01T00:00:00.000Z" });
    const newer = await s.createChat({ email: "a@b.co", sessionId: "s2", now: "2026-02-01T00:00:00.000Z" });
    if (!older.ok || !newer.ok) throw new Error("setup failed");

    const listed = await s.listChats({});
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.map((c) => c.id)).toEqual([newer.value.id, older.value.id]);
  });

  it("bumps updatedAt on touch, so the list orders by real activity", async () => {
    const s = await store();
    const created = await s.createChat({ email: "a@b.co", sessionId: "s1", now: AT });
    if (!created.ok) throw new Error("setup failed");

    const touched = await s.touchChat(created.value.id, "2027-01-01T00:00:00.000Z");
    expect(touched.ok).toBe(true);
    if (!touched.ok) return;
    expect(touched.value.updatedAt).toBe("2027-01-01T00:00:00.000Z");
  });

  it("refuses to rename or touch a chat that does not exist", async () => {
    const s = await store();
    const renamed = await s.renameChat(newChatId(), "Something");
    expect(renamed.ok).toBe(false);

    const touched = await s.touchChat(newChatId());
    expect(touched.ok).toBe(false);
  });
});

describe("#912 recording a session is idempotent", () => {
  it("findBySession returns the chat already recorded for that session", async () => {
    const s = await store();
    const first = await s.createChat({ email: "a@b.co", sessionId: "session-1" });
    if (!first.ok) throw new Error("setup failed");

    const found = await s.findBySession("a@b.co", "session-1");
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    // The SAME chat, not a second one. This is what makes the write idempotent.
    expect(found.value?.id).toBe(first.value.id);
  });

  it("does not treat another owner's identical session id as the same chat", async () => {
    const s = await store();
    await s.createChat({ email: "a@b.co", sessionId: "session-1" });

    const other = await s.findBySession("c@d.co", "session-1");
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    expect(other.value).toBeNull();
  });

  it("is null when nothing matches, and not an error", async () => {
    const s = await store();
    expect(await s.findBySession("a@b.co", "session-nope")).toEqual({ ok: true, value: null });
  });
});

describe("#912 scoping is fail-closed", () => {
  const live: Chat = {
    id: newChatId(),
    email: "a@b.co",
    tenantId: "t1",
    repoSlug: "owner/repo",
    title: "t",
    sessionId: "s",
    createdAt: AT,
    updatedAt: AT,
  };

  it("an EMPTY repo list means no repos, never 'all'", async () => {
    const s = await store();
    const created = await s.createChat({ email: "a@b.co", tenantId: "t1", repoSlug: "owner/repo", sessionId: "s" });
    if (!created.ok) throw new Error("setup failed");

    const none = await s.listChats({ email: "a@b.co", repoSlugs: [] });
    expect(none.ok).toBe(true);
    if (!none.ok) return;
    // The single easiest way to leak another tenant's conversations is treating [] as unscoped.
    expect(none.value).toEqual([]);
  });

  it("an UNDEFINED repo list is unrestricted, for an operator", async () => {
    const s = await store();
    const created = await s.createChat({ email: "a@b.co", repoSlug: "owner/repo", sessionId: "s" });
    if (!created.ok) throw new Error("setup failed");

    const all = await s.listChats({});
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    expect(all.value.map((c) => c.id)).toEqual([created.value.id]);
  });

  it("filters by tenant and repo together", async () => {
    const s = await store();
    await s.createChat({ email: "a@b.co", tenantId: "t1", repoSlug: "o/r1", sessionId: "s1" });
    await s.createChat({ email: "a@b.co", tenantId: "t1", repoSlug: "o/r2", sessionId: "s2" });
    await s.createChat({ email: "a@b.co", tenantId: "t2", repoSlug: "o/r1", sessionId: "s3" });

    const scoped = await s.listChats({ tenantId: "t1", repoSlugs: ["o/r1"] });
    expect(scoped.ok).toBe(true);
    if (!scoped.ok) return;
    expect(scoped.value).toHaveLength(1);
    expect(scoped.value[0]?.repoSlug).toBe("o/r1");
    expect(scoped.value[0]?.tenantId).toBe("t1");
  });

  it("never returns a soft-deleted chat, so the delete action needs no migration", async () => {
    const deleted: Chat = { ...live, deletedAt: "2026-03-01T00:00:00.000Z" };

    expect(isChatLive(deleted)).toBe(false);
    expect(chatMatchesFilter(deleted, {})).toBe(false);
    // Also excluded when the filter names its own repo — deletion outranks a matching scope.
    expect(chatMatchesFilter(deleted, { repoSlugs: ["owner/repo"] })).toBe(false);
  });
});

describe("#912 repo entitlement", () => {
  const owned = { assigned: true, tenant: { id: "t1" } };
  const unassigned = { assigned: false, tenant: null };
  const otherTenant = { assigned: true, tenant: { id: "t2" } };

  it("an operator sees every repo", () => {
    expect(viewerCanSeeRepo({ role: "operator" }, unassigned)).toBe(true);
  });

  it("a customer sees its own tenant's repo only", () => {
    expect(viewerCanSeeRepo({ role: "customer", tenantId: "t1" }, owned)).toBe(true);
    expect(viewerCanSeeRepo({ role: "customer", tenantId: "t1" }, otherTenant)).toBe(false);
    // An unassigned repo is the safe direction: the agent may reach it, the user may not.
    expect(viewerCanSeeRepo({ role: "customer", tenantId: "t1" }, unassigned)).toBe(false);
  });

  it("a customer with no tenant sees nothing", () => {
    expect(viewerCanSeeRepo({ role: "customer" }, owned)).toBe(false);
  });

  it("derives the list scope: operator unrestricted, customer exact, none empty", () => {
    const assignments = [
      { repoSlug: "o/r1", tenantId: "t1" },
      { repoSlug: "o/r2", tenantId: "t2" },
    ];

    expect(reposVisibleTo({ role: "operator" }, assignments)).toBeUndefined();
    expect(reposVisibleTo({ role: "customer", tenantId: "t1" }, assignments)).toEqual(["o/r1"]);
    // No assignments must be [], never undefined — undefined would mean "all".
    const none = reposVisibleTo({ role: "customer", tenantId: "t2" }, assignments);
    expect(none).toEqual(["o/r2"]);
    expect(reposVisibleTo({ role: "customer", tenantId: "t9" }, assignments)).toEqual([]);
    expect(reposVisibleTo({ role: "customer" }, assignments)).toEqual([]);
  });
});

describe("#912 model validation", () => {
  it("normalises emails and repo slugs to one canonical form", () => {
    expect(normalizeEmail("  A@B.CO  ")).toBe("a@b.co");
    expect(normalizeRepoSlug(" Owner/Repo ")).toBe("owner/repo");
    expect(() => normalizeRepoSlug("noslash")).toThrow(InvalidChatError);
  });

  it("collapses whitespace in a title and refuses an empty one", () => {
    expect(validateChatTitle("  Two   words  ")).toBe("Two words");
    expect(() => validateChatTitle("   ")).toThrow(InvalidChatError);
  });

  it("rejects a blank session id", () => {
    expect(validateSessionId(" session-1 ")).toBe("session-1");
    expect(() => validateSessionId("  ")).toThrow(InvalidChatError);
  });
});
