/**
 * Eve chat - the artifact storage provider (#915, #912 R2).
 *
 * Selected by DF_CHAT_ARTIFACT_DRIVER, exactly like every other store in this repo. The default is a
 * deployed runtime FAILS CLOSED: an unset driver would silently lose every uploaded artifact, so it THROWS
 * instead. Locally, unset means in-memory, which is what a developer wants.
 *
 * An unknown driver THROWS rather than degrading, so a typo is a clear configuration error.
 */

import { MemoryArtifactStorage } from "./artifact-storage-memory";
import { SupabaseArtifactStorage } from "./artifact-storage-supabase";
import { ArtifactStorage, isDeployedRuntime } from "./artifact-storage-deps";

export class ArtifactStorageConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtifactStorageConfigurationError";
  }
}

export type { ArtifactStorage };

const SUPPORTED =
  "supabase (leave unset for in-memory outside a deployed runtime)";

/** The in-memory adapter is a PROCESS-WIDE singleton, so two requests share one store - as a real driver would. */
let memoryStorage: MemoryArtifactStorage | null = null;

/** Test hook: drop the process-wide in-memory store so a suite starts from a known empty state. */
export function resetArtifactStorageForTests(): void {
  memoryStorage = null;
}

export function createArtifactStorage(
  env: Record<string, string | undefined> = process.env,
): ArtifactStorage {
  const driver = (env.DF_CHAT_ARTIFACT_DRIVER ?? "").trim().toLowerCase();

  if (driver === "" || driver === "memory") {
    if (isDeployedRuntime(env)) {
      throw new ArtifactStorageConfigurationError(
        "DF_CHAT_ARTIFACT_DRIVER must be set in a deployed runtime; the in-memory artifact store loses " +
          `every upload on restart. Supported drivers: ${SUPPORTED}.`,
      );
    }
    memoryStorage ??= new MemoryArtifactStorage();
    return memoryStorage;
  }

  if (driver === "supabase") {
    const url = (env.DF_SUPABASE_URL ?? "").trim();
    const serviceRoleKey = (env.DF_SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
    const bucket = (env.DF_CHAT_ARTIFACT_BUCKET ?? "").trim();
    if (!url || !serviceRoleKey || !bucket) {
      throw new ArtifactStorageConfigurationError(
        "DF_CHAT_ARTIFACT_DRIVER=supabase requires DF_SUPABASE_URL, DF_SUPABASE_SERVICE_ROLE_KEY and " +
          "DF_CHAT_ARTIFACT_BUCKET.",
      );
    }
    return new SupabaseArtifactStorage({ url, serviceRoleKey, bucket });
  }

  throw new ArtifactStorageConfigurationError(
    `Unknown DF_CHAT_ARTIFACT_DRIVER '${driver}'. Supported drivers: ${SUPPORTED}.`,
  );
}
