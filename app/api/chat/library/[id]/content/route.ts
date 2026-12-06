import { type NextRequest, NextResponse } from "next/server";
import { createArtifactStore } from "../../../../../../agent/lib/chat/artifact-store-provider";
import { createArtifactStorage } from "../../../../../../agent/lib/chat/artifact-storage-provider";
import { guardViewer } from "../../../../dark-factory/guard";
import { okJson, serviceUnavailable } from "../../../../dark-factory/responses";

/**
 * Eve chat - an artifact's content (#915, #912 R2).
 *
 * An image is served by a TIME-LIMITED signed URL - never a public one, because an artifact belongs to one
 * user. A doc has no object; its text is returned inline.
 *
 * Ownership is a read-then-check, because the store acts on an id and knows nothing about who asked. The
 * refusal is a 404, never a 403: whether another user's artifact exists is not the caller's business.
 */
const SIGNED_URL_TTL_SECONDS = 300;

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const guard = await guardViewer(request);
  if (!guard.ok) return guard.response;
  const { viewer } = guard;

  const { id } = await context.params;

  const store = createArtifactStore();
  try {
    let existing;
    try {
      existing = await store.getArtifact(id);
    } catch {
      // A malformed id throws by design; to the caller it is simply not an artifact they can address.
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }
    if (!existing.ok) return serviceUnavailable("The Library is unavailable");
    if (existing.value === null || existing.value.email !== viewer.email) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const artifact = existing.value;
    if (artifact.storagePath === null) return okJson({ artifact, content: artifact.content ?? "" });

    const storage = createArtifactStorage();
    const signed = await storage.signedUrl(artifact.storagePath, SIGNED_URL_TTL_SECONDS);
    if (!signed.ok) return serviceUnavailable("The artifact storage is unavailable");
    return okJson({ artifact, url: signed.value });
  } finally {
    await store.close?.();
  }
}
