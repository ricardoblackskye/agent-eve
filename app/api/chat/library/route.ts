import { randomUUID } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { createArtifactStore } from "../../../../agent/lib/chat/artifact-store-provider";
import { createArtifactStorage } from "../../../../agent/lib/chat/artifact-storage-provider";
import { guardViewer } from "../../dark-factory/guard";
import { okJson, serviceUnavailable } from "../../dark-factory/responses";

/**
 * Eve chat - the Library (#915, #912 R2).
 *
 * GET lists the artifacts that were SURFACED to the signed-in user in chat. The scope is the viewer's email
 * and nothing else, so the filter is applied in the store AND proven here at the route - a store that
 * filters correctly is worthless if a route forgets to pass the filter.
 *
 * POST is the MINIMAL capture path: a turn that surfaced a document or an image records it. An image's bytes
 * are written to the object store and the row keeps only the key. Only a `data:` URL is accepted for an
 * image - the framework's own file-part shape - so this route never fetches an arbitrary URL on the
 * server's behalf.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = await guardViewer(request);
  if (!guard.ok) return guard.response;
  const { viewer } = guard;

  const store = createArtifactStore();
  try {
    const listed = await store.listArtifacts({ email: viewer.email });
    if (!listed.ok) return serviceUnavailable("The Library is unavailable");
    return okJson({ artifacts: listed.value });
  } finally {
    await store.close?.();
  }
}

const DATA_URL = /^data:([^;,]+);base64,(.*)$/s;
const EXTENSIONS: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/svg+xml": ".svg",
};

function badRequest(error: string): NextResponse {
  return NextResponse.json({ error }, { status: 400 });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guard = await guardViewer(request);
  if (!guard.ok) return guard.response;
  const { viewer } = guard;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Expected a JSON body.");
  }
  if (typeof body !== "object" || body === null) return badRequest("Expected a JSON object.");

  const { sessionId, kind, title, mime, url, content } = body as {
    sessionId?: unknown;
    kind?: unknown;
    title?: unknown;
    mime?: unknown;
    url?: unknown;
    content?: unknown;
  };
  if (typeof sessionId !== "string") return badRequest("sessionId is required.");
  if (kind !== "doc" && kind !== "image") return badRequest("kind must be 'doc' or 'image'.");
  if (typeof title !== "string") return badRequest("title is required.");
  if (typeof mime !== "string") return badRequest("mime is required.");

  const store = createArtifactStore();
  try {
    // A doc is small enough to keep inline; its text never touches the object store.
    if (kind === "doc") {
      if (typeof content !== "string" || content.trim() === "") {
        return badRequest("a doc requires inline content.");
      }
      const created = await store.createArtifact({
        email: viewer.email,
        sessionId,
        kind: "doc",
        title,
        mime,
        sizeBytes: content.length,
        content,
      });
      if (!created.ok) return serviceUnavailable("The Library is unavailable");
      return NextResponse.json({ artifact: created.value }, { status: 201 });
    }

    if (typeof url !== "string") return badRequest("an image requires a data: url.");
    const match = DATA_URL.exec(url);
    if (match === null) return badRequest("the image url must be a base64 data: url.");
    const [, dataMime, base64] = match;
    if (dataMime.toLowerCase() !== mime.toLowerCase()) {
      return badRequest("the data: url media type must match mime.");
    }

    const bytes = new Uint8Array(Buffer.from(base64, "base64"));
    const storage = createArtifactStorage();
    // The id is generated up front so the object KEY and the row agree, and the key is namespaced by owner.
    const artifactId = `art_${randomUUID().replace(/-/g, "")}`;
    // Keep the owner as a PREFIX for organization, sanitised: a bucket key segment allows only
    // [A-Za-z0-9._-], and an email's '@' is not one. Ownership still comes from the ROW, not the key.
    const ownerSegment = viewer.email.replace(/[^A-Za-z0-9._-]/g, "_");
    const key = `${ownerSegment}/${artifactId}${EXTENSIONS[mime.toLowerCase()] ?? ".bin"}`;

    const put = await storage.put(key, bytes, mime);
    if (!put.ok) return serviceUnavailable("The artifact storage is unavailable");

    const created = await store.createArtifact({
      email: viewer.email,
      sessionId,
      kind: "image",
      title,
      mime,
      sizeBytes: bytes.length,
      storagePath: key,
      id: artifactId,
    });
    if (!created.ok) return serviceUnavailable("The Library is unavailable");
    return NextResponse.json({ artifact: created.value }, { status: 201 });
  } finally {
    await store.close?.();
  }
}
