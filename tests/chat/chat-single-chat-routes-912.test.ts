
/**
 * #912 R1 - the single-chat routes: rename (PATCH) and generate-title (POST).
 *
 * Both READ the chat and check ownership before acting, because the store acts on an id and knows nothing
 * about who asked. That check is the point of these tests: without it any signed-in account could rename
 * anyone's chat. The refusal must be a 404, so the existence of another account's chat is not disclosed.
 */
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const viewerRef: { current: { email: string; role: "operator" | "customer"; tenantId?: string } } = {
  current: { email: "owner@example.com", role: "customer", tenantId: "t1" },
};

vi.mock("../../app/api/dark-factory/guard", () => ({
  guardViewer: async () => ({ ok: true as const, viewer: viewerRef.current }),
}));

const { generateChatTitle } = vi.hoisted(() => ({
  generateChatTitle: vi.fn(async () => "A Generated Title"),
}));
vi.mock("../../agent/lib/chat/chat-title", async (orig) => {
  const actual = await orig<typeof import("../../agent/lib/chat/chat-title")>();
  return { ...actual, generateChatTitle };
});

const { PATCH } = await import("../../app/api/chat/chats/[id]/route");
const { POST: POST_TITLE } = await import("../../app/api/chat/chats/[id]/title/route");
const { createChatStore, resetChatStoreForTests } = await import(
  "../../agent/lib/chat/chat-store-provider"
);

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function req(method: string, body?: unknown): NextRequest {
  return new NextRequest("http://localhost/api/chat/chats/x", {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

async function seed(email: string, sessionId: string) {
  const created = await createChatStore().createChat({ email, sessionId });
  if (!created.ok) throw new Error("seed failed");
  return created.value;
}
const session = () => `s-${randomUUID().slice(0, 8)}`;

beforeEach(() => {
  resetChatStoreForTests();
  process.env.DF_CHAT_DRIVER = "memory";
  viewerRef.current = { email: "owner@example.com", role: "customer", tenantId: "t1" };
});
afterEach(() => {
  delete process.env.DF_CHAT_DRIVER;
  vi.clearAllMocks();
});

describe("#912 PATCH /api/chat/chats/[id] renames only your own chat", () => {
  it("renames a chat the caller owns", async () => {
    const chat = await seed("owner@example.com", session());
    const res = await PATCH(req("PATCH", { title: "My New Name" }), ctx(chat.id));
    expect(res.status).toBe(200);
    expect(((await json(res)).chat as { title: string }).title).toBe("My New Name");
  });

  it("refuses another account's chat with a 404, disclosing nothing", async () => {
    const chat = await seed("someone.else@example.com", session());
    const res = await PATCH(req("PATCH", { title: "Hijacked" }), ctx(chat.id));
    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({ error: "Not found." });
  });

  it("404s an id that is not a chat at all", async () => {
    const res = await PATCH(req("PATCH", { title: "x" }), ctx("not-a-real-id"));
    expect(res.status).toBe(404);
  });

  it("rejects a body that is not JSON", async () => {
    const res = await PATCH(
      new NextRequest("http://localhost/api/chat/chats/x", { method: "PATCH", body: "{{{" }),
      ctx("whatever"),
    );
    expect(res.status).toBe(400);
  });

  it("rejects a non-object body and a missing title", async () => {
    expect((await PATCH(req("PATCH", [1, 2, 3]), ctx("whatever"))).status).toBe(400);
    expect((await PATCH(req("PATCH", { title: 42 }), ctx("whatever"))).status).toBe(400);
  });
});

describe("#912 POST /api/chat/chats/[id]/title names a chat once", () => {
  it("generates a title from the first exchange and reports it generated", async () => {
    const chat = await seed("owner@example.com", session());
    generateChatTitle.mockResolvedValueOnce("Are You Alive");
    const res = await POST_TITLE(
      req("POST", { messages: [{ role: "user", text: "are you alive?" }, { role: "assistant", text: "Yes." }] }),
      ctx(chat.id),
    );
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.generated).toBe(true);
    expect((body.chat as { title: string }).title).toBe("Are You Alive");
  });

  it("leaves an already-named chat alone and does NOT call the model again", async () => {
    const chat = await seed("owner@example.com", session());
    // A user's rename must never be overwritten by a regeneration.
    await createChatStore().renameChat(chat.id, "Renamed By Hand");
    const res = await POST_TITLE(
      req("POST", { messages: [{ role: "user", text: "hi" }] }),
      ctx(chat.id),
    );
    expect(res.status).toBe(200);
    expect((await json(res)).generated).toBe(false);
    expect(generateChatTitle).not.toHaveBeenCalled();
  });

  it("reports the chat unchanged when generation falls back to the placeholder", async () => {
    const chat = await seed("owner@example.com", session());
    generateChatTitle.mockResolvedValueOnce("New chat");
    const res = await POST_TITLE(req("POST", { messages: [{ role: "user", text: "hi" }] }), ctx(chat.id));
    expect(res.status).toBe(200);
    expect((await json(res)).generated).toBe(false);
  });

  it("refuses another account's chat with a 404", async () => {
    const chat = await seed("someone.else@example.com", session());
    const res = await POST_TITLE(req("POST", { messages: [{ role: "user", text: "hi" }] }), ctx(chat.id));
    expect(res.status).toBe(404);
  });

  it("rejects a malformed exchange, and an empty one", async () => {
    expect((await POST_TITLE(req("POST", { messages: "nope" }), ctx("x"))).status).toBe(400);
    expect((await POST_TITLE(req("POST", { messages: [] }), ctx("x"))).status).toBe(400);
    expect((await POST_TITLE(req("POST", { messages: [{ role: "system", text: "x" }] }), ctx("x"))).status).toBe(400);
    expect((await POST_TITLE(req("POST", { messages: [{ role: "user", text: 1 }] }), ctx("x"))).status).toBe(400);
  });

  it("404s a title request for an id that is not a chat", async () => {
    const res = await POST_TITLE(req("POST", { messages: [{ role: "user", text: "hi" }] }), ctx("nope"));
    expect(res.status).toBe(404);
  });
});
