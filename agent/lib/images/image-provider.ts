/**
 * The image-generation seam (#917, #912 R2).
 *
 * This is the CAPABILITY the Library was missing: a canonical request/response that every provider adapter
 * implements, so the vendor never leaks past it. Moving off OpenRouter is a new adapter plus one line in the
 * factory - the tool, the chat and the Library are unchanged.
 *
 * Two error shapes, as every seam in this repo has:
 * - malformed input THROWS (`InvalidImageRequestError`) - a programmer defect, and loud;
 * - a handled but unsuccessful call returns `{ ok: false, error }` - including a provider outage, so a bad
 *   image call never becomes a rejected promise inside a turn.
 */

export type ImageProviderResult<T> = { ok: true; value: T } | { ok: false; error: string };

export class ImageProviderConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageProviderConfigurationError";
  }
}

export class InvalidImageRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidImageRequestError";
  }
}

export const IMAGE_PROMPT_MAX_CHARS = 2000;
export const IMAGE_DEFAULT_MAX_BYTES = 8_000_000;

export interface GenerateImageRequest {
  prompt: string;
  /** An optional aspect hint (`16:9`), passed through only when the provider accepts one. */
  aspectRatio?: string;
}

export interface GeneratedImage {
  bytes: Uint8Array;
  mediaType: string;
}

export interface ImageProvider {
  /** The adapter's own name - `openrouter`. */
  readonly kind: string;
  generateImage(request: GenerateImageRequest): Promise<ImageProviderResult<GeneratedImage>>;
}

export function validateImagePrompt(prompt: string): string {
  const trimmed = (prompt ?? "").trim();
  if (trimmed === "") throw new InvalidImageRequestError("an image prompt is empty");
  if (trimmed.length > IMAGE_PROMPT_MAX_CHARS) {
    throw new InvalidImageRequestError(`an image prompt exceeds ${IMAGE_PROMPT_MAX_CHARS} characters`);
  }
  return trimmed;
}

export function validateAspectRatio(value: string): string {
  const trimmed = (value ?? "").trim();
  if (!/^\d{1,2}:\d{1,2}$/.test(trimmed)) {
    throw new InvalidImageRequestError(`invalid aspect ratio: ${JSON.stringify(value)}`);
  }
  return trimmed;
}
