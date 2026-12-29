import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  localReportWriter,
  ownerScopedReports,
} from "../src/liveReportStorage.ts";
import type { Report } from "../src/types.ts";

const report: Report = {
  title: "Synthetic",
  date: "2025-01-01",
  ranks: [],
  rounds: [],
};
const codec = { encode: (report: Report) => JSON.stringify(report) };

function database(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "quiz-live-report-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "sessions.sqlite");
}

function rows(db: DatabaseSync) {
  return db
    .prepare("SELECT body FROM reports ORDER BY rowid")
    .all()
    .map(({ body }) => JSON.parse(String(body)));
}

test("a live receipt survives reopening alongside legacy reports and rejects a different snapshot", (t) => {
  const path = database(t);
  using db = new DatabaseSync(path);
  db.exec("CREATE TABLE reports(body TEXT)");
  const legacy = { ...report, title: "Legacy report" };
  db.prepare("INSERT INTO reports VALUES (?)").run(codec.encode(legacy));
  const first = localReportWriter(db, codec)(report, "game-one");
  assert.deepEqual(first, { status: "committed", id: "game-one" });

  using reopened = new DatabaseSync(path);
  const retry = localReportWriter(reopened, codec);
  assert.deepEqual(retry(report, "game-one"), first);
  assert.deepEqual(retry({ ...report, title: "Changed" }, "game-one"), {
    status: "conflict",
  });
  assert.deepEqual(retry(report, "game-two"), {
    status: "committed",
    id: "game-two",
  });
  assert.deepEqual(rows(reopened), [legacy, report, report]);
});

test("a rejected insert leaves no receipt and permits a fresh snapshot with the same key", (t) => {
  using db = new DatabaseSync(database(t));
  db.exec(
    "CREATE TABLE reports(body TEXT CHECK(json_extract(body, '$.title') <> 'Rejected'))",
  );
  const save = localReportWriter(db, codec);
  assert.deepEqual(save({ ...report, title: "Rejected" }, "game-one"), {
    status: "not-written",
  });
  assert.deepEqual(rows(db), []);
  assert.equal(
    db
      .prepare("SELECT 1 FROM sqlite_schema WHERE name='live_report_receipts'")
      .get(),
    undefined,
  );
  assert.deepEqual(save(report, "game-one"), {
    status: "committed",
    id: "game-one",
  });
  assert.deepEqual(rows(db), [report]);
});

test(
  "independent processes saving the same game return one receipt and store one report",
  { timeout: 5000 },
  async (t) => {
    const path = database(t);
    using db = new DatabaseSync(path);
    db.exec("CREATE TABLE reports(body TEXT)");
    localReportWriter(db, codec);
    const create = async () => {
      const child = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `
      import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
      import { localReportWriter } from "./src/liveReportStorage.ts";
      const db = new DatabaseSync(process.argv[1]);
      const save = localReportWriter(db, { encode: JSON.stringify });
      process.once("message", (report) => {
        process.send(save(report, "same-game"));
        db.close();
        process.disconnect();
      });
      process.send("ready");
    `,
          path,
        ],
        {
          cwd: fileURLToPath(new URL("..", import.meta.url)),
          stdio: ["ignore", "ignore", "inherit", "ipc"],
        },
      );
      t.after(() => child.kill());
      const exited = once(child, "exit");
      const [ready] = await once(child, "message");
      assert.equal(ready, "ready");
      return async () => {
        const result = once(child, "message");
        child.send(report);
        const [receipt] = await result;
        assert.deepEqual(receipt, { status: "committed", id: "same-game" });
        assert.deepEqual(await exited, [0, null]);
      };
    };
    const clients = await Promise.all([create(), create()]);
    await Promise.all(clients.map((save) => save()));
    assert.deepEqual(rows(db), [report]);
  },
);

test("scoped report stores isolate the same key and never claim legacy reports", async (t) => {
  const path = database(t);
  using db = new DatabaseSync(path);
  db.exec("CREATE TABLE reports(body TEXT)");
  const legacy = { ...report, title: "Legacy" };
  db.prepare("INSERT INTO reports VALUES (?)").run(JSON.stringify(legacy));
  assert.throws(
    () => ownerScopedReports(db, { ...codec, decode: JSON.parse }, ""),
    /Owner namespace is required/,
  );
  const a = ownerScopedReports(db, { ...codec, decode: JSON.parse }, "owner-a");
  const b = ownerScopedReports(db, { ...codec, decode: JSON.parse }, "owner-b");
  const reportA = { ...report, title: "Owner A" };
  const reportB = { ...report, title: "Owner B" };
  assert.equal(await a.get("same-key"), undefined);
  assert.deepEqual(await a.list(), { reports: [], warnings: [] });
  assert.deepEqual(a.save(reportA, "same-key"), {
    status: "committed",
    id: "same-key",
  });
  assert.deepEqual(b.save(reportB, "same-key"), {
    status: "committed",
    id: "same-key",
  });
  assert.deepEqual(a.save(reportA, "same-key"), {
    status: "committed",
    id: "same-key",
  });
  assert.deepEqual(a.save(reportB, "same-key"), { status: "conflict" });
  assert.deepEqual(await a.get("same-key"), reportA);
  assert.deepEqual(await b.get("same-key"), reportB);
  assert.deepEqual(
    (await a.list()).reports.map((r) => r.title),
    ["Owner A"],
  );
  assert.deepEqual(
    (await b.list()).reports.map((r) => r.title),
    ["Owner B"],
  );
  assert.deepEqual(localReportWriter(db, codec)(report, "same-key"), {
    status: "committed",
    id: "same-key",
  });
  assert.deepEqual(rows(db), [legacy, report]);
  using reopened = new DatabaseSync(path);
  const again = ownerScopedReports(
    reopened,
    { ...codec, decode: JSON.parse },
    "owner-a",
  );
  assert.deepEqual(await again.get("same-key"), reportA);
});

test("scoped report insertion failures leave no receipt and can be retried", async (t) => {
  using db = new DatabaseSync(database(t));
  let fails = true;
  const scoped = ownerScopedReports(
    db,
    {
      encode(value) {
        if (fails) throw Error("unavailable");
        return JSON.stringify(value);
      },
      decode: JSON.parse,
    },
    "owner-a",
  );
  assert.deepEqual(scoped.save(report, "game"), { status: "not-written" });
  assert.equal(await scoped.get("game"), undefined);
  fails = false;
  assert.deepEqual(scoped.save(report, "game"), {
    status: "committed",
    id: "game",
  });
  assert.deepEqual(await scoped.get("game"), report);
});

test("scoped lists report damage only for the selected owner", async (t) => {
  using db = new DatabaseSync(database(t));
  const scopedCodec = { ...codec, decode: JSON.parse };
  const a = ownerScopedReports(db, scopedCodec, "owner-a");
  const b = ownerScopedReports(db, scopedCodec, "owner-b");
  db.prepare("INSERT INTO owner_reports VALUES (?, ?, ?, ?)").run(
    "owner-a",
    "broken",
    "digest",
    "{",
  );
  assert.deepEqual(await a.list(), {
    reports: [],
    warnings: ["Report broken is damaged and cannot be shown."],
  });
  assert.deepEqual(await b.list(), { reports: [], warnings: [] });
});

test("scoped summaries skip malformed valid JSON without hiding healthy reports", async (t) => {
  using db = new DatabaseSync(database(t));
  const scopedCodec = { ...codec, decode: JSON.parse };
  const a = ownerScopedReports(db, scopedCodec, "owner-a");
  const b = ownerScopedReports(db, scopedCodec, "owner-b");
  const insert = db.prepare("INSERT INTO owner_reports VALUES (?, ?, ?, ?)");
  const invalid = [
    { ranks: "[]" },
    { ranks: "not-json" },
    { ranks: null },
    { ranks: undefined },
    { ranks: [{ name: 7, score: 2 }] },
    { teams: "[]" },
    { teams: null },
    { teams: [{ name: "Team", score: 2, members: "A" }] },
    { title: null },
    { date: 42 },
  ];
  for (const [i, patch] of invalid.entries())
    insert.run(
      "owner-a",
      `bad-${i}`,
      "digest",
      JSON.stringify({ ...report, ...patch }),
    );
  a.save({ ...report, title: "Healthy" }, "healthy");
  b.save({ ...report, title: "Other" }, "same-key");
  const list = await a.list();
  assert.deepEqual(
    list.reports.map((item) => item.title),
    ["Healthy"],
  );
  assert.deepEqual(
    new Set(list.warnings),
    new Set(
      invalid.map((_, i) => `Report bad-${i} is damaged and cannot be shown.`),
    ),
  );
  assert.deepEqual((await b.list()).warnings, []);
  assert.deepEqual(
    (await b.list()).reports.map((item) => item.title),
    ["Other"],
  );
});

test("scoped report summaries retain nonempty ranks and teams in newest-first order", async (t) => {
  using db = new DatabaseSync(database(t));
  const a = ownerScopedReports(db, { ...codec, decode: JSON.parse }, "owner-a");
  const older: Report = {
    ...report,
    title: "Older",
    ranks: [{ name: "Ari", score: 4 }],
    teams: [{ name: "Blue", score: 4, members: ["Ari"] }],
  };
  const newer: Report = {
    ...report,
    title: "Newer",
    ranks: [{ name: "Bo", score: 5 }],
  };
  a.save(older, "older");
  a.save(newer, "newer");
  assert.deepEqual(await a.list(), {
    warnings: [],
    reports: [
      { id: "newer", title: "Newer", date: report.date, ranks: newer.ranks },
      {
        id: "older",
        title: "Older",
        date: report.date,
        ranks: older.ranks,
        teams: older.teams,
      },
    ],
  });
});
