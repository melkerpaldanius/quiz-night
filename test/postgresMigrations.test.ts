import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyPostgresMigrations,
  verifyMigrationSet,
} from "../src/postgresMigrations.ts";
import { hostedMigrations } from "../src/postgresMigrationManifest.ts";

test("startup requires exactly the known ordered migrations", () => {
  assert.doesNotThrow(() => verifyMigrationSet(["0001", "0002", "0003"]));
  for (const versions of [
    [],
    ["0001"],
    ["0001", "0003"],
    ["0001", "0002", "0003", "0004"],
  ])
    assert.throws(() => verifyMigrationSet(versions));
});

test("runtime closes its pool once after a ready schema check", async () => {
  const { openPostgresRuntime } = await import("../src/postgresRuntime.ts");
  let closed = 0;
  const pool = {
    async query() {
      return {
        rows: hostedMigrations.map(({ version, checksum }) => ({
          body: version,
          version: checksum,
        })),
      };
    },
    async connect() {
      throw Error("not used");
    },
    async end() {
      closed++;
    },
  };
  const runtime = await openPostgresRuntime(
    "postgres://localhost/fixture",
    () => pool,
  );
  await Promise.all([runtime.close(), runtime.close()]);
  assert.equal(closed, 1);
});

test("migration file mismatch is rejected before connecting", async () => {
  const db = {
    async transaction<T>(_work: (tx: never) => Promise<T>): Promise<T> {
      throw Error("must not connect");
    },
    async query() {
      return { rows: [] };
    },
  };
  await assert.rejects(
    applyPostgresMigrations(
      db,
      hostedMigrations.map(({ version }) => ({ version, sql: "changed" })),
    ),
    /do not match/,
  );
});

test("hosted pool enforces TLS and bounded connections", async () => {
  const { hostedPostgresPool } = await import("../src/postgresPool.ts");
  assert.throws(() =>
    hostedPostgresPool("postgres://localhost/db?sslmode=disable"),
  );
  const pool = hostedPostgresPool("postgres://localhost/db");
  assert.equal(
    pool.options.ssl &&
      typeof pool.options.ssl === "object" &&
      pool.options.ssl.rejectUnauthorized,
    true,
  );
  assert.equal(pool.options.max, 5);
  await pool.end();
});

test("schema readiness rejects a ledger with an altered checksum", async () => {
  const { checkPostgresSchema } = await import("../src/postgresMigrations.ts");
  const db = {
    async query() {
      return {
        rows: hostedMigrations.map(({ version }, i) => ({
          body: version,
          version: i === 0 ? "altered" : hostedMigrations[i].checksum,
        })),
      };
    },
  };
  await assert.rejects(checkPostgresSchema(db), /incompatible/);
});

test("configured runtime requires a database URL", async () => {
  const { openConfiguredPostgres } = await import("../src/postgresPool.ts");
  assert.throws(() => openConfiguredPostgres({}), /configuration is invalid/);
});
