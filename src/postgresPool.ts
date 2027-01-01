import pg from "pg";
import { openPostgresRuntime } from "./postgresRuntime.ts";

// Only TLS-verified connections, with no URI options that override SSL settings.
export function hostedPostgresPool(url: string, max = 5) {
  const parsed = URL.parse(url);
  if (
    !parsed ||
    !["postgres:", "postgresql:"].includes(parsed.protocol) ||
    !parsed.hostname ||
    parsed.search ||
    parsed.hash ||
    !Number.isInteger(max) ||
    max < 1 ||
    max > 10
  )
    throw Error("Hosted database configuration is invalid");
  const pool = new pg.Pool({
    connectionString: url,
    max,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 10000,
    query_timeout: 15000,
    idleTimeoutMillis: 30000,
  });
  // Idle-client errors must not include credentials in logs or crash the process.
  pool.on("error", () => {});
  return pool;
}
export function openConfiguredPostgres(env: { DATABASE_URL?: string }) {
  if (!env.DATABASE_URL)
    throw Error("Hosted database configuration is invalid");
  return openPostgresRuntime(env.DATABASE_URL, hostedPostgresPool);
}
