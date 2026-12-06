/**
 * Eve chat - the artifact store driver factory (#915, #912 R2).
 *
 * The artifact index lives beside `df_chats`, so this reuses DF_CHAT_DRIVER and its connection settings -
 * one database, one driver, no second set of variables to keep in step.
 *
 * The default is a deployed runtime FAILS CLOSED: an unset driver would silently give every user an empty
 * Library, so it THROWS instead. Locally, unset means in-memory, which is what a developer wants.
 */

import { InMemoryArtifactStore, type ArtifactStore } from "./artifact-store";
import { PostgresArtifactStore } from "./artifact-store-postgres";
import { SqliteArtifactStore } from "./artifact-store-sqlite";
import { isDeployedRuntime } from "./chat-store-provider";

const SUPPORTED_DRIVERS = "postgres, sqlite (leave unset for in-memory outside a deployed runtime)";

/** The in-memory adapter is a PROCESS-WIDE singleton, so two requests share one store. */
let memoryStore: ArtifactStore | null = null;

/** Test hook: drop the process-wide in-memory store. */
export function resetArtifactStoreForTests(): void {
  memoryStore = null;
}

export function createArtifactStore(
  env: Record<string, string | undefined> = process.env,
): ArtifactStore {
  const driver = (env.DF_CHAT_DRIVER ?? "").trim().toLowerCase();

  if (driver === "" || driver === "memory") {
    if (isDeployedRuntime(env)) {
      throw new Error(
        "DF_CHAT_DRIVER must be set in a deployed runtime; the in-memory artifact store loses every " +
          `artifact on restart. Supported drivers: ${SUPPORTED_DRIVERS}.`,
      );
    }
    memoryStore ??= new InMemoryArtifactStore();
    return memoryStore;
  }

  if (driver === "sqlite") {
    if (isDeployedRuntime(env)) {
      throw new Error("The SQLite artifact store is local-only; use PostgreSQL for deployed environments.");
    }
    const path = (env.DF_CHAT_DB_PATH ?? "").trim();
    if (!path) throw new Error("DF_CHAT_DRIVER=sqlite requires DF_CHAT_DB_PATH.");
    return new SqliteArtifactStore({ path });
  }

  if (driver === "postgres") {
    const connectionString = (env.DF_CHAT_DATABASE_URL ?? "").trim();
    if (!connectionString) throw new Error("DF_CHAT_DRIVER=postgres requires DF_CHAT_DATABASE_URL.");
    return new PostgresArtifactStore({ connectionString });
  }

  throw new Error(`Unknown DF_CHAT_DRIVER '${driver}'. Supported drivers: ${SUPPORTED_DRIVERS}.`);
}
