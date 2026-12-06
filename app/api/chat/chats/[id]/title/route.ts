import { type NextRequest, NextResponse } from "next/server";
import { createChatStore } from "../../../../../../agent/lib/chat/chat-store-provider";
import {
  generateChatTitle,
  needsGeneratedTitle,
  type TitleExchange,
} from "../../../../../../agent/lib/chat/chat-title";
import { guardViewer } from "../../../../dark-factory/guard";
import { okJson, serviceUnavailable } from "../../../../dark-factory/responses";

/**
 * Eve chat — generate a chat's title (#912 R1).
 *
 * Called by the client AFTER the first turn settles, so a title never sits on the request path of a send. A
 * title is a label; it must not be able to fail a conversation.
 *
 * The caller must own the chat — the same read-then-check the rename route uses, because the store acts on an
 * id and knows nothing about who asked. A refusal is a 404, so whether another account's chat exists is not
 * disclosed.
 *
 * A chat that already has a real title is left ALONE and reported as done, which makes the endpoint safe to call
 * on every settled turn: the first call names the chat, later ones are no-ops rather than a model call each
 * time, and a user's rename can never be overwritten by a regeneration.
 */

const MAX_MESSAGES = 2;
const MAX_CHARS = 4000;

function parseExchange(body: unknown): TitleExchange[] | null {
  if (typeof body !== "object" || body === null) return null;
  const { messages } = body as { messages?: unknown };
  if (!Array.isArray(messages)) return null;

  const parsed: TitleExchange[] = [];
  for (const entry of messages.slice(0, MAX_MESSAGES)) {
    if (typeof entry !== "object" || entry === null) return null;
    const { role, text } = entry as { role?: unknown; text?: unknown };
    if (role !== "user" && role !== "assistant") return null;
    if (typeof text !== "string") return null;
    parsed.push({ role, text: text.slice(0, MAX_CHARS) });
  }
  return parsed.length === 0 ? null : parsed;
}

export async function POST(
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
  const exchange = parseExchange(body);
  if (exchange === null) {
    return NextResponse.json(
      { error: "messages must be a non-empty list of { role, text }." },
      { status: 400 },
    );
  }

  const chatStore = createChatStore();
  try {
    let existing;
    try {
      existing = await chatStore.getChat(id);
    } catch {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }
    if (!existing.ok) return serviceUnavailable("Chats are unavailable");
    if (existing.value === null || existing.value.email !== viewer.email) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    // Already named, by generation or by hand: leave it. Never overwrite a user's rename.
    if (!needsGeneratedTitle(existing.value.title)) {
      return okJson({ chat: existing.value, generated: false });
    }

    const title = await generateChatTitle(exchange);
    if (!needsGeneratedTitle(title)) {
      const renamed = await chatStore.renameChat(id, title);
      if (renamed.ok) return okJson({ chat: renamed.value, generated: true });
    }
    // Generation fell back to the placeholder: report the chat unchanged rather than an error.
    return okJson({ chat: existing.value, generated: false });
  } finally {
    await chatStore.close?.();
  }
}
