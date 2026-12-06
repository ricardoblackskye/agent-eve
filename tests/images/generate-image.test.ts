/**
 * #917 - the generate_image tool.
 *
 * The tool is a PURE CAPABILITY: it produces an image and hands it back, and reports a missing provider or a
 * provider failure as a MESSAGE rather than throwing into a turn. The provider is mocked - this is about the
 * tool's contract, not about OpenRouter.
 */
import { describe, expect, it, vi } from "vitest";

const { createImageProvider } = vi.hoisted(() => ({ createImageProvider: vi.fn() }));
vi.mock("../../agent/lib/images/image-provider-factory", () => ({ createImageProvider }));

const tool = (await import("../../agent/tools/generate_image")).default;
const ctx = {} as never;

/** `execute` is typed as possibly-async-iterable; these tests always take the single-value form. */
type ToolOutput =
  | { success: false; error: string }
  | { success: true; imageBase64: string; mediaType: string; filename: string };
const run = async (prompt = "a cat"): Promise<ToolOutput> =>
  (await tool.execute({ prompt }, ctx)) as ToolOutput;

describe("#917 the generate_image tool", () => {
  it("reports plainly when no provider is configured", async () => {
    createImageProvider.mockReturnValue(null);
    const out = await run();
    expect(out.success).toBe(false);
    expect(out.success === false ? out.error : "").toMatch(/No image provider is configured/);
  });

  it("reports a provider failure as a message, never a throw", async () => {
    createImageProvider.mockReturnValue({
      kind: "openrouter",
      generateImage: async () => ({ ok: false, error: "the provider refused the prompt" }),
    });
    const out = await run();
    expect(out.success).toBe(false);
    expect(out.success === false ? out.error : "").toBe("the provider refused the prompt");
  });

  it("surfaces a factory configuration error rather than crashing", async () => {
    createImageProvider.mockImplementation(() => {
      throw new Error("EVE_IMAGE_DRIVER=openrouter requires OPENROUTER_API_KEY.");
    });
    const out = await run();
    expect(out.success).toBe(false);
    expect(out.success === false ? out.error : "").toMatch(/OPENROUTER_API_KEY/);
  });

  it("returns the image as base64 and hands the MODEL a file part", async () => {
    createImageProvider.mockReturnValue({
      kind: "openrouter",
      generateImage: async () => ({
        ok: true,
        value: { bytes: new Uint8Array([1, 2, 3]), mediaType: "image/png" },
      }),
    });
    const out = await run();
    expect(out.success).toBe(true);
    expect(out.success === true ? out.imageBase64 : "").toBe(Buffer.from([1, 2, 3]).toString("base64"));

    const modelOutput = await tool.toModelOutput?.(out, ctx);
    expect(modelOutput?.type).toBe("content");
    const parts = modelOutput?.type === "content" ? modelOutput.value : [];
    const file = parts.find((p) => p.type === "file");
    expect(file?.type).toBe("file");
    expect(file?.type === "file" ? file.mediaType : "").toBe("image/png");
  });

  it("shows the model the FAILURE text when generation failed", async () => {
    createImageProvider.mockReturnValue(null);
    const out = await run();
    const modelOutput = await tool.toModelOutput?.(out, ctx);
    expect(modelOutput?.type).toBe("error-text");
  });
});
