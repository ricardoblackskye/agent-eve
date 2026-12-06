import { beforeEach, describe, expect, it } from "vitest";
import {
  ChatConfigurationError,
  createChatStore,
  isChatStorePersistent,
  resetChatStoreForTests,
} from "../../agent/lib/chat/chat-store-provider";

/**
 * #912 the chat store driver factory.
 *
 * The two decisions that matter are the defaults, and both are safety decisions:
 *   - LOCALLY, unset means in-memory (what a developer wants);
 *   - DEPLOYED, unset THROWS, because an unset driver would give every user an empty, ephemeral chat list
 *     that silently loses conversations on the next restart.
 * A typo must also surface as an error rather than degrade into a quiet data-loss path.
 */
describe("#912 the chat store driver factory", () => {
  beforeEach(() => resetChatStoreForTests());

  it("defaults to in-memory outside a deployed runtime", () => {
    expect(createChatStore({}).mode).toBe("memory");
    expect(createChatStore({ DF_CHAT_DRIVER: "memory" }).mode).toBe("memory");
  });

  it("hands back ONE process-wide in-memory store, not a fresh one per call", () => {
    // Two requests seeing two different stores is the bug this guards: a route test would pass while proving
    // nothing, and a developer would watch data vanish between requests.
    const a = createChatStore({});
    const b = createChatStore({});
    expect(a).toBe(b);
    resetChatStoreForTests();
    expect(createChatStore({})).not.toBe(a);
  });

  it("THROWS rather than defaulting to in-memory in a deployed runtime (NODE_ENV=production)", () => {
    expect(() => createChatStore({ NODE_ENV: "production" })).toThrow(ChatConfigurationError);
    expect(() => createChatStore({ NODE_ENV: "production" })).toThrow(/DF_CHAT_DRIVER must be set/);
  });

  it("treats a Vercel preview as deployed, so an unset driver cannot lose preview traces", () => {
    expect(() =>
      createChatStore({ DF_PLATFORM_PROVIDER: "vercel", VERCEL_ENV: "preview" }),
    ).toThrow(ChatConfigurationError);
    expect(() =>
      createChatStore({ DF_PLATFORM_PROVIDER: "vercel", VERCEL_ENV: "production" }),
    ).toThrow(ChatConfigurationError);
  });

  it("refuses an explicit in-memory driver when deployed", () => {
    expect(() => createChatStore({ NODE_ENV: "production", DF_CHAT_DRIVER: "memory" })).toThrow(
      /in-memory chat store loses every/,
    );
  });

  it("refuses sqlite when deployed, because a container filesystem is not storage", () => {
    expect(() =>
      createChatStore({ NODE_ENV: "production", DF_CHAT_DRIVER: "sqlite", DF_CHAT_DB_PATH: "x.db" }),
    ).toThrow(/local-only/);
  });

  it("requires a path for sqlite", () => {
    expect(() => createChatStore({ DF_CHAT_DRIVER: "sqlite" })).toThrow(/requires DF_CHAT_DB_PATH/);
    expect(createChatStore({ DF_CHAT_DRIVER: "sqlite", DF_CHAT_DB_PATH: "chats.db" }).mode).toBe("sqlite");
  });

  it("requires a postgres URL, and rejects one that is not postgres", () => {
    expect(() => createChatStore({ DF_CHAT_DRIVER: "postgres" })).toThrow(
      /requires DF_CHAT_DATABASE_URL/,
    );
    expect(() =>
      createChatStore({ DF_CHAT_DRIVER: "postgres", DF_CHAT_DATABASE_URL: "mysql://x" }),
    ).toThrow(/must use a postgres/);
    expect(
      createChatStore({
        DF_CHAT_DRIVER: "postgres",
        DF_CHAT_DATABASE_URL: "postgresql://user@host/db",
      }).mode,
    ).toBe("postgres");
  });

  it("THROWS on an unknown driver instead of degrading silently", () => {
    expect(() => createChatStore({ DF_CHAT_DRIVER: "unknown-driver" })).toThrow(/Unknown DF_CHAT_DRIVER/);
  });

  it("normalises the driver case and whitespace", () => {
    expect(createChatStore({ DF_CHAT_DRIVER: "  POSTGRES ", DF_CHAT_DATABASE_URL: "postgres://h/d" }).mode)
      .toBe("postgres");
  });

  it("reports whether the store persists anywhere", () => {
    expect(isChatStorePersistent({})).toBe(false);
    expect(isChatStorePersistent({ DF_CHAT_DRIVER: "memory" })).toBe(false);
    expect(isChatStorePersistent({ DF_CHAT_DRIVER: "sqlite" })).toBe(true);
    expect(isChatStorePersistent({ DF_CHAT_DRIVER: "postgres" })).toBe(true);
  });
});
