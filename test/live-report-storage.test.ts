import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { localReportWriter } from "../src/liveReportStorage.ts";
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
