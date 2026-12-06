/**
 * #912 R1 — the chat routes enforce their own scoping.
 *
 * This is the acceptance criterion that matters: a chat list is the first surface here that returns
 * another person's content, so "a customer cannot see or create a chat for a repo outside its tenant" is
 * proven at the ROUTE, not merely in the store. A store that filters correctly is worthless if a route
 * forgets to pass the filter.
 *
 * The guard is mocked so a request can arrive as any viewer without a session cookie, and the stores run
 * in-memory so the assertions are about scoping rather than SQL.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const viewerRef: { current: { email: string; role: "operator" | "customer"; tenantId?: string } } = {
  current: { email: "customer@example.com", role: "customer", tenantId: "t1" },
};

vi.mock("../../app/api/dark-factory/guard", () => ({
  guardViewer: async () => ({ ok: true as const, viewer: viewerRef.current }),
}));

const { GET, POST } = await import("../../app/api/chat/chats/route");
const { resetChatStoreForTests } = await import("../../agent/lib/chat/chat-store-provider");

function request(method: string, body?: unknown): NextRequest {
  return new NextRequest("http://localhost/api/chat/chats", {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(async () => {
  // Start from an empty store. NOTE: no `vi.resetModules()` - that would give the TEST a different module
  // instance from the one the ROUTE holds, so the reset would apply to the wrong store.
  resetChatStoreForTests();
  process.env.DF_CHAT_DRIVER = "memory";
  process.env.DF_TENANT_DRIVER = "memory";
  process.env.DF_MEMBERSHIP_DRIVER = "memory";
  viewerRef.current = { email: "customer@example.com", role: "customer", tenantId: "t1" };
});

afterEach(() => {
  delete process.env.DF_CHAT_DRIVER;
});

describe("#912 the chat routes scope what they return", () => {
  it("a chat created by one account is not listed for another", async () => {
    const created = await POST(request("POST", { sessionId: "session-1" }));
    expect(created.status).toBe(201);

    viewerRef.current = { email: "someone.else@example.com", role: "customer", tenantId: "t1" };
    const listed = await GET(request("GET"));
    expect(listed.status).toBe(200);
    // Scoped to THIS test's session: an absolute empty-list assertion is a latent flake once the store is shared.
    const rows = (await json(listed)).chats as { sessionId: string }[];
    expect(rows.some((row) => row.sessionId === "session-1")).toBe(false);
  });

  it("refuses to create a chat for a repo no tenant owns (unassigned is not allowed)", async () => {
    // The memory tenant store has no assignments, so an unassigned repo must be refused rather than
    // defaulting to allow — the direction that would leak.
    const refused = await POST(request("POST", { sessionId: "session-1", repoSlug: "owner/repo" }));
    expect(refused.status).toBe(403);
    expect(await json(refused)).toEqual({ error: "Forbidden." });
  });

  it("an operator is unscoped, so an unassigned repo is visible to them", async () => {
    viewerRef.current = { email: "operator@example.com", role: "operator" };
    const created = await POST(request("POST", { sessionId: "session-1", repoSlug: "owner/repo" }));
    expect(created.status).toBe(201);
  });

  it("records a session ONCE: a second POST returns the existing chat, and one row exists", async () => {
    const first = await POST(request("POST", { sessionId: "session-dup" }));
    expect(first.status).toBe(201);
    const second = await POST(request("POST", { sessionId: "session-dup" }));
    // Not a second chat: the existing one, so a reload or a repeat onSessionChange cannot duplicate a row.
    expect(second.status).toBe(200);

    const a = (await json(first)).chat as { id: string };
    const b = (await json(second)).chat as { id: string };
    expect(b.id).toBe(a.id);

    const rows = (await json(await GET(request("GET")))).chats as { sessionId: string }[];
    expect(rows.filter((row) => row.sessionId === "session-dup")).toHaveLength(1);
  });

  it("rejects a body with no sessionId", async () => {
    const bad = await POST(request("POST", {}));
    expect(bad.status).toBe(400);
  });

  it("never trusts a caller-supplied owner or tenant", async () => {
    const created = await POST(
      request("POST", {
        sessionId: "session-1",
        // Neither of these may influence ownership: the guard's viewer is the only source.
        email: "victim@example.com",
        tenantId: "t-other",
      }),
    );
    expect(created.status).toBe(201);
    const chat = (await json(created)).chat as Record<string, unknown>;
    expect(chat.email).toBe("customer@example.com");
    expect(chat.tenantId).toBe("t1");
  });
});
