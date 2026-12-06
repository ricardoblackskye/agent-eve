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
  process.env.DF_CHAT_DRIVER = "memory";
  process.env.DF_TENANT_DRIVER = "memory";
  process.env.DF_MEMBERSHIP_DRIVER = "memory";
  viewerRef.current = { email: "customer@example.com", role: "customer", tenantId: "t1" };
});

afterEach(() => {
  vi.resetModules();
});

describe("#912 the chat routes scope what they return", () => {
  it("a chat created by one account is not listed for another", async () => {
    const created = await POST(request("POST", { sessionId: "session-1" }));
    expect(created.status).toBe(201);

    viewerRef.current = { email: "someone.else@example.com", role: "customer", tenantId: "t1" };
    const listed = await GET(request("GET"));
    expect(listed.status).toBe(200);
    expect((await json(listed)).chats).toEqual([]);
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
