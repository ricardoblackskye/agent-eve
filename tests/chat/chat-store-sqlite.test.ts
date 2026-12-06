import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteChatStore } from "../../agent/lib/chat/chat-store-sqlite";
import { describeChatStoreContract } from "./support/chat-store-contract";

/**
 * The SQLite adapter, against a real file database.
 *
 * `DF_CHAT_DRIVER=sqlite` is the local default, so this is the adapter a developer runs. It needs no
 * service, which also makes it the one adapter whose coverage cannot silently skip.
 */
describeChatStoreContract(
  "#912 the sqlite chat store (integration, real file)",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "chat-store-"));
    const store = new SqliteChatStore({ path: join(dir, "chats.sqlite"), id: "test" });
    return {
      store,
      cleanup: () => {
        store.close();
        rmSync(dir, { recursive: true, force: true });
      },
    };
  },
  () => randomUUID().slice(0, 8),
);

describe("#912 the sqlite chat store fails closed", () => {
  it("reports ok:false rather than throwing when the database cannot be opened", async () => {
    const store = new SqliteChatStore({ path: "unused.sqlite", id: "broken", openError: "nope" });
    const result = await store.createChat({ email: "a@b.co", sessionId: "session-broken" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("nope");
    expect((await store.listChats({ email: "a@b.co" })).ok).toBe(false);
  });
});
