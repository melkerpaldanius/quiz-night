import assert from "node:assert/strict";
import { test } from "node:test";
import { postgresLiveReports } from "../src/postgresLiveReports.ts";
import type { Report } from "../src/types.ts";

test("live report adapter retains owner-bound reports and retry semantics", async () => {
  const rows = new Map<string, { owner: string; id: string; body: string }>();
  const db = {
    async query(sql: string, args: readonly unknown[]) {
      const [owner, id, body] = args as [string, string, string];
      const key = `${owner}\0${id}`;
      if (sql.startsWith("INSERT")) {
        if (!rows.has(key)) rows.set(key, { owner, id, body });
        return { rows: [rows.get(key)!] };
      }
      if (sql.includes("ORDER BY"))
        return {
          rows: [...rows.values()].filter((row) => row.owner === owner),
        };
      return { rows: rows.has(key) ? [rows.get(key)!] : [] };
    },
  };
  const a = postgresLiveReports(db, "a");
  const b = postgresLiveReports(db, "b");
  const report: Report = {
    title: "Synthetic",
    date: "2026-01-01T00:00:00.000Z",
    ranks: [],
    rounds: [],
  };
  assert.deepEqual(await a.save(report, "one"), {
    status: "committed",
    id: "one",
  });
  assert.deepEqual(await a.save(report, "one"), {
    status: "committed",
    id: "one",
  });
  assert.deepEqual(await a.save({ ...report, title: "Changed" }, "one"), {
    status: "conflict",
  });
  assert.deepEqual(await a.report("live:one"), report);
  assert.equal(await b.report("live:one"), undefined);
  assert.deepEqual(
    (await a.library()).reports.map((item) => item.id),
    ["live:one"],
  );
  assert.deepEqual((await b.library()).reports, []);
});
