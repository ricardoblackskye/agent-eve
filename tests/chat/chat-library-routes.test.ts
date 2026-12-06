/**
 * #915 - the Library routes.
 *
 * The Library is the FIRST surface that returns a user's own generated content, so "another user's artifact
 * is a 404" is proven at the ROUTE, not only in the store. A store that scopes correctly is worthless if a
 * route forgets to pass the viewer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const viewerRef: { current: { email: string; role: "operator" | "customer"; tenantId?: string } } = {
  current: { email: "owner@example.com", role: "customer", tenantId: "t1" },
};
vi.mock("../../app/api/dark-factory/guard", () => ({
  guardViewer: async () => ({ ok: true as const, viewer: viewerRef.current }),
}));

const { GET, POST } = await import("../../app/api/chat/library/route");
const { GET: GET_CONTENT } = await import("../../app/api/chat/library/[id]/content/route");
const { createArtifactStore, resetArtifactStoreForTests } = await import(
  "../../agent/lib/chat/artifact-store-provider"
);
const { createArtifactStorage, resetArtifactStorageForTests } = await import(
  "../../agent/lib/chat/artifact-storage-provider"
);

const req = () => new NextRequest("http://localhost/api/chat/library", { method: "GET" });
function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/chat/library", {
    method: "POST",
    body: JSON.stringify(body),
  });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const PNG_DATA_URL = "data:image/png;base64," + Buffer.from([137, 80, 78, 71]).toString("base64");

async function seedImage(email: string, path: string) {
  const store = createArtifactStore();
  const storage = createArtifactStorage();
  await storage.put(path, new Uint8Array([1, 2, 3]), "image/png");
  const created = await store.createArtifact({
    email,
    sessionId: "session-1",
    kind: "image",
    title: "A diagram",
    mime: "image/png",
    sizeBytes: 3,
    storagePath: path,
  });
  if (!created.ok) throw new Error("seed failed");
  return created.value.id;
}

beforeEach(() => {
  resetArtifactStoreForTests();
  resetArtifactStorageForTests();
  process.env.DF_CHAT_DRIVER = "memory";
  viewerRef.current = { email: "owner@example.com", role: "customer", tenantId: "t1" };
});
afterEach(() => {
  delete process.env.DF_CHAT_DRIVER;
});

describe("#915 GET /api/chat/library scopes to the signed-in user", () => {
  it("lists only the viewer's artifacts", async () => {
    await seedImage("owner@example.com", "owner/a.png");
    await seedImage("someone.else@example.com", "other/b.png");

    const res = await GET(req());
    expect(res.status).toBe(200);
    const artifacts = ((await res.json()) as { artifacts: { title: string }[] }).artifacts;
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0].title).toBe("A diagram");
  });

  it("serves an owned image as a time-limited URL", async () => {
    const id = await seedImage("owner@example.com", "owner/a.png");
    const res = await GET_CONTENT(req(), ctx(id));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url?: string };
    expect(body.url).toContain("owner/a.png");
  });

  it("returns a doc's text inline rather than a URL", async () => {
    const store = createArtifactStore();
    const created = await store.createArtifact({
      email: "owner@example.com",
      sessionId: "session-1",
      kind: "doc",
      title: "Notes",
      mime: "text/markdown",
      sizeBytes: 10,
      content: "# Hello",
    });
    const id = created.ok ? created.value.id : "";
    const res = await GET_CONTENT(req(), ctx(id));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { content?: string };
    expect(body.content).toBe("# Hello");
  });

  it("refuses another user's artifact with a 404, disclosing nothing", async () => {
    const id = await seedImage("someone.else@example.com", "other/b.png");
    const res = await GET_CONTENT(req(), ctx(id));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found." });
  });

  it("404s an id that is not an artifact at all", async () => {
    const res = await GET_CONTENT(req(), ctx("not-a-real-id"));
    expect(res.status).toBe(404);
  });
});

describe("#915 POST /api/chat/library records what a turn surfaced", () => {
  it("records an image, writes its bytes to storage and keeps only the key", async () => {
    const res = await POST(
      post({
        sessionId: "session-1",
        kind: "image",
        title: "diagram.png",
        mime: "image/png",
        url: PNG_DATA_URL,
      }),
    );
    expect(res.status).toBe(201);
    const artifact = (
      (await res.json()) as { artifact: { id: string; storagePath: string | null; email: string } }
    ).artifact;
    expect(artifact.email).toBe("owner@example.com");
    expect(artifact.storagePath).toContain("owner_example.com/");

    // The bytes are in the store, not the row - that is the whole point of the split.
    const storage = createArtifactStorage();
    const got = await storage.get!(artifact.storagePath as string);
    expect(got.ok && Array.from(got.value)).toEqual([137, 80, 78, 71]);
  });

  it("records a doc inline, with no storage key", async () => {
    const res = await POST(
      post({ sessionId: "session-1", kind: "doc", title: "Notes", mime: "text/markdown", content: "# Hello" }),
    );
    expect(res.status).toBe(201);
    const artifact = ((await res.json()) as { artifact: { storagePath: string | null; content: string } })
      .artifact;
    expect(artifact.storagePath).toBeNull();
    expect(artifact.content).toBe("# Hello");
  });

  it("refuses a non-data url, a media-type mismatch, and a missing session", async () => {
    const base = { sessionId: "session-1", kind: "image", title: "x", mime: "image/png" };
    expect((await POST(post({ ...base, url: "https://example.com/x.png" }))).status).toBe(400);
    expect((await POST(post({ ...base, url: "data:image/gif;base64,AAAA" }))).status).toBe(400);
    expect((await POST(post({ kind: "doc", title: "x", mime: "text/plain", content: "a" }))).status).toBe(400);
  });

  it("records the artifact against the VIEWER, not the request body", async () => {
    viewerRef.current = { email: "someone@example.com", role: "customer", tenantId: "t1" };
    const res = await POST(
      post({ sessionId: "session-1", kind: "doc", title: "x", mime: "text/plain", content: "a" }),
    );
    const artifact = ((await res.json()) as { artifact: { email: string } }).artifact;
    expect(artifact.email).toBe("someone@example.com");
  });
});
