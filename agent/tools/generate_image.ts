import { defineTool, toolOutput, toolOutputPart } from "eve/tools";
import { z } from "zod";
import { createImageProvider } from "../lib/images/image-provider-factory";

/**
 * Generate an image from a text prompt (#917, #912 R2).
 *
 * The tool is a PURE CAPABILITY: it produces an image and hands it back, and knows nothing about the
 * Library. The image reaches the model as a `file` part via `toModelOutput`, and the chat's capture picks
 * a file out of a tool result up as a second source - so ANY tool that returns an image lands in the
 * user's Library without importing the Library.
 *
 * The bytes go to the model as raw BASE64, not a `data:` URL: eve rejects raw bytes because they do not
 * survive the durable JSON boundary, and the `file` builder is what encodes that.
 */
export default defineTool({
  description:
    "Generate an image from a text prompt and show it to the user. Use this when the user asks for a " +
    "picture, illustration, diagram, logo or any other image. Returns the image to the conversation.",
  inputSchema: z.object({
    prompt: z.string().describe("What to draw. Be specific about subject, style and composition."),
    aspectRatio: z
      .string()
      .optional()
      .describe("Optional aspect hint such as '16:9' or '1:1'."),
    filename: z.string().optional().describe("Optional filename for the saved image."),
  }),
  async execute({ prompt, aspectRatio, filename }) {
    let provider;
    try {
      provider = createImageProvider();
    } catch (error) {
      return {
        success: false as const,
        error: error instanceof Error ? error.message : "the image provider is misconfigured",
      };
    }
    if (provider === null) {
      return {
        success: false as const,
        // Reported plainly rather than pretending: an unset driver means no image capability.
        error: "No image provider is configured. Set EVE_IMAGE_DRIVER=openrouter to enable image generation.",
      };
    }

    const result = await provider.generateImage(
      aspectRatio === undefined ? { prompt } : { prompt, aspectRatio },
    );
    if (!result.ok) return { success: false as const, error: result.error };

    return {
      success: true as const,
      imageBase64: Buffer.from(result.value.bytes).toString("base64"),
      mediaType: result.value.mediaType,
      filename: filename ?? "image.png",
    };
  },
  toModelOutput(output) {
    if (!output.success) return toolOutput.errorText(output.error);
    return toolOutput.content([
      toolOutputPart.text(`Generated an image (${output.mediaType}).`),
      toolOutputPart.file(output.imageBase64, {
        mediaType: output.mediaType,
        filename: output.filename,
      }),
    ]);
  },
});
