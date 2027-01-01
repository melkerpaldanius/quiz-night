import { readFile } from "node:fs/promises";
import { hostedMigrations } from "../src/postgresMigrationManifest.ts";
import { applyPostgresMigrations } from "../src/postgresMigrations.ts";
import { hostedPostgresPool } from "../src/postgresPool.ts";
import {
  migrationConfirmation,
  matchMigrationTarget,
} from "../src/migrationConfirmation.ts";
import { nodePostgresTransaction } from "../src/nodePostgresTransaction.ts";

// Explicit operator command. Never run from the server startup path.
try {
  const target = migrationConfirmation(process.argv.slice(2));
  const url = process.env.DATABASE_URL_UNPOOLED;
  if (!url) throw Error();
  matchMigrationTarget(url, target);
  const migrations = await Promise.all(
    hostedMigrations.map(async ({ version, file }) => ({
      version,
      sql: await readFile(
        new URL("../migrations/" + file, import.meta.url),
        "utf8",
      ),
    })),
  );
  const pool = hostedPostgresPool(url, 1);
  try {
    await applyPostgresMigrations(nodePostgresTransaction(pool), migrations);
  } finally {
    await pool.end();
  }
  console.log("Hosted database migrations complete.");
} catch {
  console.error("Hosted database migration failed.");
  process.exitCode = 1;
}
