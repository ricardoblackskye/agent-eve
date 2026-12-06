/**
 * #917 - the image provider seam.
 *
 * Two seams matter: malformed input THROWS while a provider failure is a handled `{ ok: false }`; and the
 * vendor stays behind one adapter, selected by configuration, so a swap is a new adapter plus one line.
 */
import { describe, expect, it, vi } from "vitest";
import {
  InvalidImageRequestError,
  validateAspectRatio,
  validateImagePrompt,
} from "../../agent/lib/images/image-provider";
import { OpenRouterImageProvider } from "../../agent/lib/images/image-provider-openrouter";
import { createImageProvider } from "../../agent/lib/images/image-provider-factory";

const B64 = Buffer.from([1, 2, 3, 4]).toString("base64");
type FetchLike = typeof fetch;
const withFetch = (impl: FetchLike) =>
  new OpenRouterImageProvider({ apiKey: "k", model: "a/model", fetchImpl: impl });
const json = (body: unknown, status = 200) =>
  (async () => ({ ok: status < 400, status, json: async () => body })) as unknown as FetchLike;

describe("#917 the image request validators", () => {
  it("trims a prompt, and rejects an empty or over-long one", () => {
    expect(validateImagePrompt("  a cat ")).toBe("a cat");
    expect(() => validateImagePrompt("   ")).toThrow(InvalidImageRequestError);
    expect(() => validateImagePrompt("x".repeat(2001))).toThrow(/exceeds/);
  });

  it("accepts a w:h aspect ratio and rejects anything else", () => {
    expect(validateAspectRatio("16:9")).toBe("16:9");
    expect(() => validateAspectRatio("wide")).toThrow(/aspect ratio/);
  });
});

describe("#917 the OpenRouter adapter", () => {
  it("posts to the images endpoint and returns the inline bytes", async () => {
    const fetchMock = vi.fn(json({ data: [{ b64_json: B64, media_type: "image/png" }] }));
    const result = await withFetch(fetchMock).generateImage({ prompt: "a cat", aspectRatio: "16:9" });

    expect(result.ok && Array.from(result.value.bytes)).toEqual([1, 2, 3, 4]);
    expect(result.ok && result.value.mediaType).toBe("image/png");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    expect(String(url)).toBe("https://openrouter.ai/api/v1/images");
    expect(JSON.parse(init.body)).toMatchObject({
      model: "a/model",
      prompt: "a cat",
      response_format: "b64_json",
      aspect_ratio: "16:9",
    });
  });

  it("reports a non-200 as a handled error", async () => {
    const result = await withFetch(json({}, 429)).generateImage({ prompt: "a cat" });
    expect(result.ok).toBe(false);
    expect(result.ok === false ? result.error : "").toMatch(/429/);
  });

  it("reports a response that carries no image, no data, or an empty image", async () => {
    expect((await withFetch(json({ data: [] })).generateImage({ prompt: "x" })).ok).toBe(false);
    expect((await withFetch(json({ data: [{}] })).generateImage({ prompt: "x" })).ok).toBe(false);
    expect(
      (await withFetch(json({ data: [{ b64_json: "" }] })).generateImage({ prompt: "x" })).ok,
    ).toBe(false);
  });

  it("refuses a payload larger than the cap", async () => {
    const big = Buffer.alloc(64).toString("base64");
    const capped = new OpenRouterImageProvider({
      apiKey: "k",
      model: "a/model",
      maxBytes: 8,
      fetchImpl: json({ data: [{ b64_json: big, media_type: "image/png" }] }),
    });
    const result = await capped.generateImage({ prompt: "x" });
    expect(result.ok).toBe(false);
    expect(result.ok === false ? result.error : "").toMatch(/larger than/);
  });

  it("turns a transport throw into a handled error, never a rejected promise", async () => {
    const boom = (async () => {
      throw new Error("network down");
    }) as unknown as FetchLike;
    const result = await withFetch(boom).generateImage({ prompt: "x" });
    expect(result.ok).toBe(false);
    expect(result.ok === false ? result.error : "").toBe("network down");
  });
});

describe("#917 the image provider factory", () => {
  it("returns null when no driver is set, rather than inventing a model", () => {
    expect(createImageProvider({})).toBeNull();
  });

  it("requires the OpenRouter key once the driver is selected", () => {
    expect(() => createImageProvider({ EVE_IMAGE_DRIVER: "openrouter" })).toThrow(/OPENROUTER_API_KEY/);
  });

  it("builds the OpenRouter adapter, honouring the model and cap overrides", () => {
    const provider = createImageProvider({
      EVE_IMAGE_DRIVER: "openrouter",
      OPENROUTER_API_KEY: "k",
      EVE_IMAGE_MODEL: "x/y",
      EVE_IMAGE_MAX_BYTES: "1000",
    });
    expect(provider?.kind).toBe("openrouter");
  });

  it("falls back to the default model and cap when they are unset or unusable", () => {
    const provider = createImageProvider({
      EVE_IMAGE_DRIVER: "openrouter",
      OPENROUTER_API_KEY: "k",
      EVE_IMAGE_MAX_BYTES: "not-a-number",
    });
    expect(provider?.kind).toBe("openrouter");
  });

  it("THROWS on an unknown driver instead of degrading silently", () => {
    expect(() => createImageProvider({ EVE_IMAGE_DRIVER: "s3" })).toThrow(/Unknown EVE_IMAGE_DRIVER/);
  });
});
