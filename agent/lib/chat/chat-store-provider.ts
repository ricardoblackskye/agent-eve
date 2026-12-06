/**
 * Eve chat — chat store driver factory (#912 R1).
 *
 * Selected by `DF_CHAT_DRIVER`, like every other Dark Factory store.
 *
 * **The default is a deployed runtime FAILS CLOSED.** The tenant registry defaults to in-memory because
 * nothing leaving the process is safe there. Chat data is the opposite: an unset driver in a deployed
 * runtime would silently give every user an empty, ephemeral chat list — so it throws instead. Locally,
 * unset means in-memory, which is what a developer wants.
 *
 * An unknown driver THROWS rather than degrading silently, so a typo surfaces as a clear configuration
 * error instead of quietly losing conversations.
 */

import { InMemoryChatStore, type ChatStore } from "./chat-store";
import { PostgresChatStore } from "./chat-store-postgres";
import { SqliteChatStore } from "./chat-store-sqlite";

export class ChatConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChatConfigurationError";
  }
}

const SUPPORTED_DRIVERS = "postgres, sqlite (leave unset for in-memory outside a deployed runtime)";

export function isDeployedRuntime(env: Record<string, string | undefined>): boolean {
  const nodeEnv = (env.NODE_ENV ?? "").trim().toLowerCase();
  if (nodeEnv === "production") return true;
  const provider = (env.DF_PLATFORM_PROVIDER ?? "").trim().toLowerCase();
  const stage = (provider === "vercel" ? env.VERCEL_ENV : env.DF_DEPLOYMENT_ENV)
    ?.trim()
    .toLowerCase();
  return stage === "preview" || stage === "production";
}

/**
 * The in-memory adapter is a PROCESS-WIDE singleton.
 *
 * A fresh instance per call would make the memory driver mean "nothing survives a request" — so two requests
 * would see two different stores, and a route test would pass while proving nothing. One store per process
 * behaves like a real driver, which is what a local developer and a route test both expect.
 */
let memoryStore: ChatStore | null = null;

/**
 * Test hook: drop the process-wide in-memory store.
 *
 * A suite that shares the singleton must be able to start each test from a known empty state. This is explicit
 * rather than a module reset, so the store the TEST sees is the same instance the ROUTE uses.
 */
export function resetChatStoreForTests(): void {
  memoryStore = null;
}

/** Select the chat store driver. Throws on a bad or missing configuration in a deployed runtime. */
export function createChatStore(
  env: Record<string, string | undefined> = process.env,
): ChatStore {
  const driver = (env.DF_CHAT_DRIVER ?? "").trim().toLowerCase();

  if (driver === "" || driver === "memory") {
    if (isDeployedRuntime(env)) {
      throw new ChatConfigurationError(
        "DF_CHAT_DRIVER must be set in a deployed runtime; the in-memory chat store loses every " +
          `conversation on restart. Supported drivers: ${SUPPORTED_DRIVERS}.`,
      );
    }
    memoryStore ??= new InMemoryChatStore();
    return memoryStore;
  }

  if (driver === "sqlite") {
    if (isDeployedRuntime(env)) {
      throw new ChatConfigurationError(
        "The SQLite chat store is local-only; use PostgreSQL for deployed environments.",
      );
    }
    const path = (env.DF_CHAT_DB_PATH ?? "").trim();
    if (!path) {
      throw new ChatConfigurationError("DF_CHAT_DRIVER=sqlite requires DF_CHAT_DB_PATH.");
    }
    return new SqliteChatStore({ path });
  }

  if (driver === "postgres") {
    const connectionString = (env.DF_CHAT_DATABASE_URL ?? "").trim();
    if (!connectionString) {
      throw new ChatConfigurationError(
        "DF_CHAT_DRIVER=postgres requires DF_CHAT_DATABASE_URL.",
      );
    }
    if (!/^postgres(?:ql)?:\/\//i.test(connectionString)) {
      throw new ChatConfigurationError(
        "DF_CHAT_DATABASE_URL must use a postgres:// or postgresql:// URL.",
      );
    }
    return new PostgresChatStore({ connectionString });
  }

  throw new ChatConfigurationError(
    `Unknown DF_CHAT_DRIVER '${driver}'. Supported drivers: ${SUPPORTED_DRIVERS}.`,
  );
}

/**
 * Whether the chat store persists anywhere. A deployed runtime always does (or `createChatStore`
 * would have thrown); locally this is false with the in-memory default.
 */
export function isChatStorePersistent(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const driver = (env.DF_CHAT_DRIVER ?? "").trim().toLowerCase();
  return driver === "postgres" || driver === "sqlite";
}
