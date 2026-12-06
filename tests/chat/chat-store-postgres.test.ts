import { randomUUID } from "node:crypto";
import { describe } from "vitest";
import { PostgresChatStore } from "../../agent/lib/chat/chat-store-postgres";
import { testDsnFor } from "../dark-factory/pg-test-helpers";
import { describeChatStoreContract } from "./support/chat-store-contract";

/**
 * The Postgres adapter - the one production runs, so its contract matters most.
 *
 * Gated exactly like the repo's other Postgres suites: it RUNS in CI (which provides a service container)
 * and SKIPS locally without the DSN. It deliberately reuses one of the variables CI already exports rather
 * than inventing a new one, because a suite gated on a variable CI does not set would skip there too and
 * contribute no coverage at all.
 *
 * `testDsnFor` gives this suite its own SCHEMA, so parallel workers cannot collide.
 */
const baseDsn = process.env.DF_TENANT_TEST_DATABASE_URL;
const databaseUrl = baseDsn ? testDsnFor(baseDsn, "chat_store_postgres") : undefined;

describeChatStoreContract(
  "#912 the postgres chat store (integration)",
  async () => {
    const store = new PostgresChatStore({ connectionString: databaseUrl!, id: "test" });
    return { store, cleanup: () => store.close() };
  },
  () => randomUUID().slice(0, 8),
  Boolean(databaseUrl),
);
