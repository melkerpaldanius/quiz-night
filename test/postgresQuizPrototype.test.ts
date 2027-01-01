import assert from "node:assert/strict";
import { test } from "node:test";
import { createHostedApi } from "../src/api.ts";
import { hostedHttpHandler } from "../src/hostedHttp.ts";
import { composeIdentity, type AccountId } from "../src/identity.ts";
import { postgresQuizPrototype } from "../src/postgresQuizPrototype.ts";
import { draft, question } from "./evening.ts";

type Row = {
  owner: string;
  id: string;
  body: string | null;
  version: string | null;
  ordinal: number;
};
type Connection = {
  query(sql: string, args: readonly unknown[]): Promise<{ rows: Row[] }>;
};
type Database = Connection & {
  transaction<T>(work: (tx: Connection) => Promise<T>): Promise<T>;
};
// This is a contract double, not a PostgreSQL implementation or concurrency proof.
function fakeDatabase() {
  const rows = new Map<string, Row>();
  let sequence = 0;
  const db: Database = {
    async query(sql: string, args: readonly unknown[]) {
      const [owner, id, body, version] = args as [
        string,
        string,
        string,
        string,
      ];
      const key = `${owner}\0${id}`;
      const row = rows.get(key);
      if (sql.startsWith("INSERT")) {
        if (!row)
          rows.set(key, {
            owner,
            id,
            body: null,
            version: null,
            ordinal: ++sequence,
          });
        return { rows: [] };
      }
      if (sql.startsWith("UPDATE")) {
        assert.ok(row);
        Object.assign(row, { body, version, ordinal: ++sequence });
        return { rows: [] };
      }
      if (sql.startsWith("DELETE")) {
        if (row && (!sql.includes("body IS NULL") || row.body === null))
          rows.delete(key);
        return { rows: [] };
      }
      if (sql.includes("ORDER BY ordinal"))
        return {
          rows: [...rows.values()]
            .filter((r) => r.owner === owner && r.body !== null)
            .sort((a, b) => b.ordinal - a.ordinal),
        };
      return {
        rows:
          row && (!sql.includes("body IS NOT NULL") || row.body !== null)
            ? [row]
            : [],
      };
    },
    async transaction<T>(work: (tx: Connection) => Promise<T>) {
      return work(db);
    },
  };
  return db;
}

test("owner-fixed quiz prototype honors create, retry, conflict and conditional delete", async () => {
  const db = fakeDatabase();
  const a = postgresQuizPrototype(db, "a");
  const b = postgresQuizPrototype(db, "b");
  const quizA = draft({ id: "same", title: "A", questions: [question()] });
  const quizB = draft({ id: "same", title: "B", questions: [question()] });
  assert.equal(await a.saveIfVersion(quizA, "stale"), undefined);
  assert.equal(await a.get("same"), undefined);
  const savedA = await a.saveIfVersion(quizA, undefined);
  const savedB = await b.saveIfVersion(quizB, undefined);
  assert.ok(savedA && savedB);
  assert.equal((await a.get("same"))?.title, "A");
  assert.equal((await b.get("same"))?.title, "B");
  assert.deepEqual(await a.saveIfVersion(quizA, "stale"), savedA);
  assert.equal(
    await a.saveIfVersion({ ...quizA, title: "Changed" }, "stale"),
    undefined,
  );
  const next = await a.saveIfVersion(
    { ...quizA, title: "Changed" },
    savedA.version,
  );
  assert.ok(next);
  assert.equal(await a.deleteIfVersion("same", savedA.stamp, undefined), false);
  assert.equal(
    await a.deleteIfVersion("same", undefined, savedA.version),
    false,
  );
  assert.equal(await a.deleteIfVersion("same", undefined, next.version), true);
  assert.equal(await a.get("same"), undefined);
  assert.equal((await b.get("same"))?.title, "B");
  assert.equal(await b.deleteIfVersion("same", savedB.stamp, undefined), true);
  assert.equal(await a.deleteIfVersion("same", "anything", undefined), true);
});

test("library summaries exclude full quiz answers and reject cross-owner reads", async () => {
  const db = fakeDatabase();
  const a = postgresQuizPrototype(db, "a");
  const b = postgresQuizPrototype(db, "b");
  await a.saveIfVersion(
    draft({ id: "a", title: "First", questions: [question()] }),
    undefined,
  );
  await a.saveIfVersion(
    draft({ id: "b", title: "Second", questions: [question()] }),
    undefined,
  );
  const warnings: string[] = [];
  const summaries = await a.list(warnings);
  assert.deepEqual(
    summaries.map((q) => q.title),
    ["Second", "First"],
  );
  assert.equal(JSON.stringify(summaries).includes("correct"), false);
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    (await a.legacyList([])).map((quiz) => quiz.title),
    ["Second", "First"],
  );
  assert.equal(await b.get("a"), undefined);
  assert.deepEqual(await b.list([]), []);
  assert.equal(await a.cover("a"), undefined);
});

function hostedFixture() {
  const db = fakeDatabase();
  const identity = composeIdentity({
    profile: "hosted",
    origins: ["https://quiz.test"],
    now: () => 1,
    async resolve(credential) {
      if (credential !== "a" && credential !== "b") return;
      return {
        principal: { role: "host", account: credential as AccountId },
        expiresAt: 2,
        revoked: false,
      };
    },
  });
  const hostSessions = {
    add: async () => {},
    setLastDate: async () => false,
    stop: async () => {},
    report: async () => undefined,
    library: async () => ({ warnings: [], reports: [], tasks: [] }),
  };
  const api = createHostedApi({
    identity,
    now: () => 1,
    guestSessions: {
      assignment: async () => undefined,
      submit: async () => "missing" as const,
    },
    async ownerData(owner) {
      return { store: postgresQuizPrototype(db, owner), hostSessions };
    },
  });
  const handle = hostedHttpHandler(api);
  return async (
    action: string,
    credential: string | undefined,
    body: Record<string, unknown>,
  ) => {
    const response = await handle(
      new Request(`https://quiz.test/api/${action}`, {
        method: "POST",
        headers: {
          Origin: "https://quiz.test",
          "Content-Type": "application/json",
          ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
        },
        body: JSON.stringify({ ...body, id: "same" }),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
}

test("hosted API selects the prototype for the verified owner", async () => {
  const call = hostedFixture();
  for (const owner of ["a", "b"]) {
    const quiz = draft({ id: "same", title: owner, questions: [question()] });
    assert.equal(
      (await call("save", owner, { quiz, owner: "other" })).status,
      200,
    );
    const read = await call("quiz", owner, {});
    assert.equal((read.body as { quiz: { title: string } }).quiz.title, owner);
  }
  assert.equal((await call("quiz", undefined, {})).status, 403);
  const shelf = await call("library", "a", { summaries: true });
  assert.deepEqual(
    (shelf.body as { quizzes: { title: string }[] }).quizzes.map(
      (q) => q.title,
    ),
    ["a"],
  );
});
