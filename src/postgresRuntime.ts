import { nodePostgresTransaction } from "./nodePostgresTransaction.ts";
import { checkPostgresSchema } from "./postgresMigrations.ts";

type Pool = Parameters<typeof nodePostgresTransaction>[0] & {
  end(): Promise<void>;
};

// The composition root supplies DATABASE_URL and a node-postgres pool factory.
export async function openPostgresRuntime(
  url: string,
  createPool: (url: string) => Pool,
) {
  const parsed = URL.parse(url);
  if (!parsed || !["postgres:", "postgresql:"].includes(parsed.protocol))
    throw Error("Hosted database configuration is invalid");
  let pool: Pool | undefined;
  try {
    pool = createPool(url);
    const database = nodePostgresTransaction(pool);
    await checkPostgresSchema(database);
    let closing: Promise<void> | undefined;
    return { database, close: () => (closing ??= pool!.end()) };
  } catch {
    // Connection errors may contain credentials; do not propagate them.
    if (pool) await pool.end().catch(() => {});
    throw Error("Hosted database is unavailable or schema is not ready");
  }
}
