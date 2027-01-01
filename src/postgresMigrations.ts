import { createHash } from "node:crypto";
import { hostedMigrations } from "./postgresMigrationManifest.ts";

type Row = { body: string | null; version: string | null };
type Connection = {
  query(sql: string, args: readonly unknown[]): Promise<{ rows: Row[] }>;
};
type Database = Connection & {
  transaction<T>(work: (tx: Connection) => Promise<T>): Promise<T>;
};
export type Migration = { version: string; sql: string };
const versions = hostedMigrations.map(({ version }) => version);
export function verifyMigrationSet(found: string[]) {
  if (
    found.length !== versions.length ||
    found.some((v, i) => v !== versions[i])
  )
    throw Error("Hosted database schema is not ready");
}
function checkRows(rows: Row[], complete: boolean) {
  if (
    (complete && rows.length !== versions.length) ||
    rows.length > versions.length ||
    rows.some(
      (row, i) =>
        row.body !== versions[i] ||
        row.version !== hostedMigrations[i].checksum,
    )
  )
    throw Error("Hosted database migration history is incompatible");
}
export async function checkPostgresSchema(db: Connection) {
  const result = await db.query(
    "SELECT version AS body, checksum AS version FROM hosted_schema_migrations ORDER BY hosted_schema_migrations.version",
    [],
  );
  checkRows(result.rows, true);
}
// Only reviewed, exact file bytes are accepted; run through a direct connection.
export async function applyPostgresMigrations(
  db: Database,
  migrations: Migration[],
) {
  verifyMigrationSet(migrations.map(({ version }) => version));
  if (
    migrations.some(
      (m, i) =>
        createHash("sha256").update(m.sql).digest("hex") !==
        hostedMigrations[i].checksum,
    )
  )
    throw Error("Hosted migration files do not match the reviewed manifest");
  await db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(7241183)", []);
    await tx.query(
      "CREATE TABLE IF NOT EXISTS hosted_schema_migrations (version text PRIMARY KEY, checksum text NOT NULL)",
      [],
    );
    const result = await tx.query(
      "SELECT version AS body, checksum AS version FROM hosted_schema_migrations ORDER BY hosted_schema_migrations.version",
      [],
    );
    checkRows(result.rows, false);
    for (const [i, migration] of migrations.entries()) {
      if (i < result.rows.length) continue;
      await tx.query(migration.sql, []);
      await tx.query(
        "INSERT INTO hosted_schema_migrations (version,checksum) VALUES ($1,$2)",
        [migration.version, hostedMigrations[i].checksum],
      );
    }
  });
}
