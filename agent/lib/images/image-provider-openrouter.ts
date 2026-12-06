import {
  type GeneratedImage,
  type GenerateImageRequest,
  type ImageProvider,
  type ImageProviderResult,
  IMAGE_DEFAULT_MAX_BYTES,
  validateAspectRatio,
  validateImagePrompt,
} from "./image-provider";

export interface OpenRouterImageOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  maxBytes?: number;
  /** Injectable so a test can assert the request without a network. */
  fetchImpl?: typeof fetch;
}

const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";

/**
 * The OpenRouter image adapter (#917) - the ONLY module that knows OpenRouter exists.
 *
 * It speaks OpenRouter's Image API over plain `fetch`; no vendor SDK. `response_format: "b64_json"` asks for
 * the bytes INLINE, so there is no second outbound request and no URL-fetching from the server.
 */
export class OpenRouterImageProvider implements ImageProvider {
  readonly kind = "openrouter";

  constructor(private readonly options: OpenRouterImageOptions) {}

  private base(): string {
    return (this.options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  }

  private request(): typeof fetch {
    return this.options.fetchImpl ?? fetch;
  }

  async generateImage(request: GenerateImageRequest): Promise<ImageProviderResult<GeneratedImage>> {
    const prompt = validateImagePrompt(request.prompt);
    const aspectRatio =
      request.aspectRatio === undefined ? undefined : validateAspectRatio(request.aspectRatio);
    const maxBytes = this.options.maxBytes ?? IMAGE_DEFAULT_MAX_BYTES;

    try {
      const response = await this.request()(`${this.base()}/images`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: this.options.model,
          prompt,
          response_format: "b64_json",
          n: 1,
          ...(aspectRatio === undefined ? {} : { aspect_ratio: aspectRatio }),
        }),
      });

      if (!response.ok) return { ok: false, error: `image generation failed (${response.status})` };

      const body = (await response.json()) as { data?: { b64_json?: string; media_type?: string }[] };
      const first = body.data?.[0];
      if (first === undefined) return { ok: false, error: "the image provider returned no image" };
      if (typeof first.b64_json !== "string" || first.b64_json === "") {
        return { ok: false, error: "the image provider returned no image data" };
      }

      const bytes = new Uint8Array(Buffer.from(first.b64_json, "base64"));
      if (bytes.length === 0) return { ok: false, error: "the image provider returned an empty image" };
      if (bytes.length > maxBytes) {
        return { ok: false, error: `the image is larger than the ${maxBytes} byte limit` };
      }
      return { ok: true, value: { bytes, mediaType: first.media_type ?? "image/png" } };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "image generation failed" };
    }
  }
}
