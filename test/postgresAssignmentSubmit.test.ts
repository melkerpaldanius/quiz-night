import assert from "node:assert/strict";
import { test } from "node:test";
import { postgresAssignmentSubmit } from "../src/postgresAssignmentSubmit.ts";
import type { Report } from "../src/types.ts";

const report = {
  ranks: [{ name: "Synthetic", score: 4 }],
  rounds: [{ results: [{ answer: [0] }] }],
} as unknown as Report;

test("PostgreSQL submission checks a task before accepting an attempt", async () => {
  const statements: string[] = [];
  const db = {
    async transaction<T>(
      work: (tx: {
        query(
          sql: string,
          args: readonly unknown[],
        ): Promise<{ rows: { body: string | null; version: string | null }[] }>;
      }) => Promise<T>,
    ) {
      return work({
        async query(sql) {
          statements.push(sql);
          return { rows: [] };
        },
      });
    },
  };
  assert.equal(
    await postgresAssignmentSubmit(db)("missing", "attempt", report, () => 1),
    "missing",
  );
  assert.equal(statements.length, 1);
});

test("PostgreSQL assignment lookup returns no task for an unknown link", async () => {
  const { postgresAssignmentTasks } =
    await import("../src/postgresAssignmentTasks.ts");
  const tasks = postgresAssignmentTasks({
    async query() {
      return { rows: [] };
    },
  });
  assert.equal(await tasks.assignment("missing", () => 1), undefined);
  assert.throws(() => tasks.host(""));
});

test("PostgreSQL session composition rejects unknown report IDs", async () => {
  const { postgresAssignmentSessions } =
    await import("../src/postgresAssignmentSessions.ts");
  const db = {
    async query() {
      return { rows: [] };
    },
    async transaction<T>(
      work: (tx: { query(): Promise<{ rows: never[] }> }) => Promise<T>,
    ) {
      return work({
        async query() {
          return { rows: [] };
        },
      });
    },
  };
  const sessions = postgresAssignmentSessions(db);
  assert.equal(await sessions.host("owner").report("assignment:0"), undefined);
  assert.equal(await sessions.host("owner").report("invalid"), undefined);
});
