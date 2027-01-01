// Compatible with a node-postgres Pool supplied by the composition root.
// The pool and its configuration are owned by that root.
type Result = { rows: { body: string | null; version: string | null }[] };
type Queryable = { query(sql: string, values?: unknown[]): Promise<Result> };
type Client = Queryable & { release(destroy?: boolean): void };
type Pool = Queryable & { connect(): Promise<Client> };

type Connection = {
  query(sql: string, args: readonly unknown[]): Promise<Result>;
};

export function nodePostgresTransaction(pool: Pool) {
  return {
    query: (sql: string, args: readonly unknown[]) =>
      pool.query(sql, [...args]),
    async transaction<T>(work: (tx: Connection) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      let begun = false;
      let discard = false;
      try {
        await client.query("BEGIN");
        begun = true;
        const result = await work({
          query: (sql, args) => client.query(sql, [...args]),
        });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        if (begun) {
          try {
            await client.query("ROLLBACK");
          } catch {
            discard = true;
          }
        } else discard = true;
        throw error;
      } finally {
        client.release(discard);
      }
    },
  };
}
