import { join } from "node:path";
import type { Pool, PoolClient } from "pg";

/** Read proof only. A joined history must not invent old pgmigrations rows to
 * satisfy a consumer. No DDL, grant, repair or runtime commissioning happens.
 * The selected pool must already be allowed to read the schema receipt;
 * permission errors are absence of proof, never a reason to grant access.
 */
export async function migrationAppliedViaReviewedJoin(pool: Pool, migration: string): Promise<boolean> {
  let client: PoolClient | undefined;
  try {
    const dir = join(__dirname, "..", "..", "migrations");
    const history = require(join(dir, "support", "history-join-v1.cjs")) as {
      JOIN_NAME: string;
      combined: readonly string[];
      selectCatalog: (db: PoolClient, dir: string) => Promise<{ lineage: string }>;
      ledger: (db: PoolClient) => Promise<string[]>;
      receiptFor: (lineage: string) => { executed_names: readonly string[] };
    };
    if (!history.combined.includes(migration)) return false;
    client = await pool.connect();
    // One consistent committed snapshot for both the ledger and receipt.
    // This is not a catalog selection followed by a migration runner.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { lineage } = await history.selectCatalog(client, dir);
    const names = await history.ledger(client);
    const applied = names.includes(history.JOIN_NAME) && history.receiptFor(lineage).executed_names.includes(migration);
    await client.query("COMMIT");
    return applied;
  } catch {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    return false;
  } finally {
    client?.release();
  }
}
