import { randomUUID } from "node:crypto";
import { describe } from "vitest";
import { PostgresArtifactStore } from "../../agent/lib/chat/artifact-store-postgres";
import { testDsnFor } from "../dark-factory/pg-test-helpers";
import { runArtifactStoreContract } from "./support/artifact-store-contract";

/**
 * The Postgres artifact adapter - the one production runs, so its contract matters most.
 *
 * Gated like the repo's other Postgres suites: it RUNS in CI (which provides the service container) and
 * SKIPS locally without the DSN. `testDsnFor` gives it its own schema, so parallel workers cannot collide.
 */
const baseDsn = process.env.DF_TENANT_TEST_DATABASE_URL;
const databaseUrl = baseDsn ? testDsnFor(baseDsn, "artifact_store_postgres") : undefined;

runArtifactStoreContract(
  "#915 the postgres artifact store (integration)",
  async () => {
    const store = new PostgresArtifactStore({ connectionString: databaseUrl!, id: "test" });
    return { store, cleanup: () => store.close() };
  },
  Boolean(databaseUrl),
  () => randomUUID().slice(0, 8),
);
