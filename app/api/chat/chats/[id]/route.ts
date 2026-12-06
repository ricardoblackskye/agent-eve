import { type NextRequest, NextResponse } from "next/server";
import { createChatStore } from "../../../../../agent/lib/chat/chat-store-provider";
import { guardViewer } from "../../../dark-factory/guard";
import { okJson, serviceUnavailable } from "../../../dark-factory/responses";

/**
 * Eve chat — a single chat (#912 R1).
 *
 * `PATCH` renames. Renaming is the only mutation R1 exposes; delete is deliberately deferred, and the
 * model is already soft-delete ready for it.
 *
 * ## Ownership is checked here, not in the store
 *
 * `chatStore.renameChat` acts on an id and knows nothing about who asked. So the route reads the chat
 * first and refuses unless the caller owns it. A store method that took a chat id and trusted the caller
 * would be one missing check away from letting any signed-in account rename any chat.
 *
 * The refusal is a 404, not a 403: whether another account's chat exists is not the caller's business.
 */
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const guard = await guardViewer(request);
  if (!guard.ok) return guard.response;
  const { viewer } = guard;

  const { id } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ error: "Expected a JSON object." }, { status: 400 });
  }
  const { title } = body as { title?: unknown };
  if (typeof title !== "string") {
    return NextResponse.json({ error: "title is required." }, { status: 400 });
  }

  const chatStore = createChatStore();
  try {
    let existing;
    try {
      existing = await chatStore.getChat(id);
    } catch {
      // A malformed id throws by design; to the caller it is simply not a chat they can address.
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }
    if (!existing.ok) return serviceUnavailable("Chats are unavailable");
    if (existing.value === null || existing.value.email !== viewer.email) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const renamed = await chatStore.renameChat(id, title);
    if (!renamed.ok) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return okJson({ chat: renamed.value });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Invalid chat." },
      { status: 400 },
    );
  } finally {
    await chatStore.close?.();
  }
}
