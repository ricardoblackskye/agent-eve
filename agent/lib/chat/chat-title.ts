/**
 * Eve chat — model-generated titles (#912 R1).
 *
 * A chat's title is generated from a summary of the first exchange, through the SAME model factory the chat and
 * the subagents use (#878) rather than a second, parallel way to reach a model.
 *
 * **It can never fail the conversation.** Every path returns a usable title: a generation error, an empty
 * response or an over-long one all fall back to `UNTITLED_CHAT_TITLE`. A title is a label, and a label must not
 * be able to break a chat that is otherwise working.
 *
 * The output is clamped and flattened (quotes stripped, newlines collapsed) because it is rendered straight into
 * a list row — a multi-line or quoted title is a rendering defect, not a style preference.
 */

import { generateText } from "ai";
import { resolveChatModelWithId } from "../../chat-model";
import {
  CHAT_TITLE_MAX_LENGTH,
  UNTITLED_CHAT_TITLE,
  validateChatTitle,
} from "./chat";

export interface TitleExchange {
  role: "user" | "assistant";
  text: string;
}

/** How much of the exchange to send. A title needs the gist, not the transcript. */
const MAX_CHARS_PER_MESSAGE = 2000;

const SYSTEM = [
  "You write a short title for a chat conversation.",
  "Reply with the title only - no quotes, no trailing punctuation, no explanation.",
  `Use at most ${CHAT_TITLE_MAX_LENGTH} characters and at most 8 words.`,
  "Write it in the same language the user wrote in.",
].join(" ");

/** Trim each message so a long first turn cannot dominate the request. */
export function buildTitlePrompt(exchange: readonly TitleExchange[]): string {
  return exchange
    .slice(0, 2)
    .map((message) => {
      const text = message.text.replace(/\s+/g, " ").trim();
      const clipped =
        text.length > MAX_CHARS_PER_MESSAGE ? `${text.slice(0, MAX_CHARS_PER_MESSAGE)}\u2026` : text;
      return `${message.role === "user" ? "User" : "Assistant"}: ${clipped}`;
    })
    .join("\n\n");
}

/** Flatten model output into something a list row can render. */
export function normalizeGeneratedTitle(raw: string): string {
  const flattened = raw
    .replace(/\s+/g, " ")
    .trim()
    // Models quote titles even when told not to; strip a single wrapping pair.
    .replace(/^["'\u201c\u2018]+/, "")
    .replace(/["'\u201d\u2019]+$/, "")
    .replace(/[.:;,]+$/, "")
    .trim();

  if (flattened.length === 0) return UNTITLED_CHAT_TITLE;
  if (flattened.length <= CHAT_TITLE_MAX_LENGTH) return flattened;
  return `${flattened.slice(0, CHAT_TITLE_MAX_LENGTH - 1).trimEnd()}\u2026`;
}

/**
 * Generate a title, or return `UNTITLED_CHAT_TITLE`. Never throws.
 *
 * `deps.generate` is injectable so the unit tests exercise this contract without a provider.
 */
export async function generateChatTitle(
  exchange: readonly TitleExchange[],
  deps: { generate?: (prompt: string, system: string) => Promise<string> } = {},
): Promise<string> {
  if (exchange.length === 0) return UNTITLED_CHAT_TITLE;

  const generate =
    deps.generate ??
    (async (prompt: string, system: string) => {
      const { model } = resolveChatModelWithId();
      const result = await generateText({ model, system, prompt });
      return result.text;
    });

  try {
    const raw = await generate(buildTitlePrompt(exchange), SYSTEM);
    return normalizeGeneratedTitle(raw);
  } catch {
    // A title is a label. It is never allowed to break the chat.
    return UNTITLED_CHAT_TITLE;
  }
}

/** Whether a stored title is still the placeholder, i.e. worth generating. */
export function needsGeneratedTitle(title: string): boolean {
  return title === UNTITLED_CHAT_TITLE;
}

/** Exported for the route, so the length rule lives in one place. */
export { CHAT_TITLE_MAX_LENGTH, validateChatTitle };
