/**
 * The image provider factory (#917).
 *
 * Selected by EVE_IMAGE_DRIVER. An UNSET driver means no provider is configured: this returns null rather
 * than inventing a model, and the tool reports that plainly to the agent. An unknown driver THROWS, so a
 * typo is a clear configuration error instead of a silently missing capability.
 */

import { type ImageProvider, ImageProviderConfigurationError, IMAGE_DEFAULT_MAX_BYTES } from "./image-provider";
import { OpenRouterImageProvider } from "./image-provider-openrouter";

export const DEFAULT_IMAGE_MODEL = "google/gemini-3.1-flash-lite-image";

export function createImageProvider(
  env: Record<string, string | undefined> = process.env,
): ImageProvider | null {
  const driver = (env.EVE_IMAGE_DRIVER ?? "").trim().toLowerCase();
  if (driver === "") return null;

  if (driver === "openrouter") {
    const apiKey = (env.OPENROUTER_API_KEY ?? "").trim();
    if (!apiKey) {
      throw new ImageProviderConfigurationError("EVE_IMAGE_DRIVER=openrouter requires OPENROUTER_API_KEY.");
    }
    const model = (env.EVE_IMAGE_MODEL ?? "").trim() || DEFAULT_IMAGE_MODEL;
    const parsed = Number((env.EVE_IMAGE_MAX_BYTES ?? "").trim());
    const maxBytes = Number.isFinite(parsed) && parsed > 0 ? parsed : IMAGE_DEFAULT_MAX_BYTES;
    return new OpenRouterImageProvider({ apiKey, model, maxBytes });
  }

  throw new ImageProviderConfigurationError(
    `Unknown EVE_IMAGE_DRIVER '${driver}'. Supported drivers: openrouter.`,
  );
}
