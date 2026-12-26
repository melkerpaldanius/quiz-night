import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch } from "../src/server.ts";
import type { Quiz, Report } from "../src/types.ts";
import { draft, question } from "./evening.ts";

const invisible = "\u200b\u2060";

// The table and the last date of an assignment, on the real server with a
// database and a clock of the test's own.

const minute = 60_000;
const until = Date.UTC(2027, 0, 1, 20);
const quiz = draft({
  questions: [question(), question({ prompt: "And which now?" })],
});
const right = [[0], [0]];
const half = [[0], [1]];
const wrong = [[1], [1]];

async function serve(
  t: TestContext,
  dir = mkdtempSync(join(tmpdir(), "quiz-assignment-")),
) {
  const clock = { now: until - 60 * minute };
  let app = await launch(dir, 0, () => clock.now);
  t.after(() => app.close());
  // Without a token, as a phone, unless the host asks.
  const post = async (action: string, body: object = {}, token = "") => {
    const response = await fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const asHost = (action: string, body: object = {}) =>
    post(action, body, app.secret);
  const host = async (action: string, body: object = {}) => {
    const { status, body: data } = await asHost(action, body);
    assert.equal(status, 200, action + " " + JSON.stringify(data));
    return data;
  };
  async function assign(patch: Partial<Quiz> = {}): Promise<string> {
    const { id } = await host("save", { quiz: { ...quiz, id: "", ...patch } });
    return (await host("assign", { id })).id;
  }
  let attempts = 0;
  const newAttempt = () => String(++attempts).padStart(32, "0");
  const submit = (id: string, name: string, answers: unknown, more = {}) =>
    post("submit", { id, name, answers, attemptId: newAttempt(), ...more });
  const library = () => host("library");
  return {
    dir,
    clock,
    post,
    asHost,
    host,
    assign,
    submit,
    library,
    task: async (id: string) =>
      (await library()).tasks.find((t: { id: string }) => t.id === id),
    reports: async (): Promise<Report[]> => (await library()).reports,
    async restart() {
      await app.close();
      app = await launch(dir, 0, () => clock.now);
    },
  };
}

test("everyone who answered is in one table, and only the first attempt counts", async (t) => {
  const { assign, submit, task, reports, restart } = await serve(t);
  const id = await assign();
  const other = await assign({ title: "Another" });
  assert.deepEqual((await task(id)).table, []);
  assert.deepEqual((await submit(id, "Ari", half)).body, { score: 1000 });
  assert.deepEqual((await submit(id, " ARI ", right)).body, { score: 2000 });
  await submit(id, "Bo", right);
  await submit(id, "Cy", half);
  // A page from before attempts had an ID.
  await submit(id, "Di", wrong, { attemptId: undefined });
  await submit(id, "Di", right, { attemptId: undefined });
  await submit(other, "Ari", right);
  const table = [
    { name: "Bo", score: 2000, attempts: 1 },
    { name: "Ari", score: 1000, attempts: 2 },
    { name: "Cy", score: 1000, attempts: 1 },
    { name: "Di", score: 0, attempts: 2 },
  ];
  assert.deepEqual((await task(id)).table, table);
  assert.deepEqual((await task(other)).table, [
    { name: "Ari", score: 2000, attempts: 1 },
  ]);
  // Each attempt still has a report, with the name as it was typed.
  const names = (await reports()).map(({ ranks }) => ranks[0].name);
  assert.deepEqual(names, ["Ari", "Di", "Di", "Cy", "Bo", "ARI", "Ari"]);
  await restart();
  assert.deepEqual((await task(id)).table, table);
});

test("a full class that answers at once gets one row each", async (t) => {
  const { assign, submit, task } = await serve(t);
  const id = await assign();
  const names = Array.from({ length: 30 }, (_, i) => "Pupil " + i);
  const sent = names.flatMap((name) => [
    submit(id, name, right),
    submit(id, name, right),
  ]);
  for (const { status } of await Promise.all(sent)) assert.equal(status, 200);
  const { table } = await task(id);
  assert.deepEqual(
    table.map(({ name }: { name: string }) => name).sort(),
    names.sort(),
  );
  for (const row of table) assert.equal(row.attempts, 2);
});

test("an assignment opens and takes answers until the last date, not after it", async (t) => {
  const { clock, host, post, assign, submit, task, reports } = await serve(t);
  const id = await assign();
  assert.equal((await task(id)).until, undefined);
  assert.equal("until" in (await post("task", { id })).body, false);
  await host("lastDate", { id, until });

  clock.now = until - minute;
  assert.equal((await task(id)).closed, false);
  const opened = await post("task", { id });
  assert.equal(opened.status, 200);
  assert.equal(opened.body.until, until);
  assert.equal((await submit(id, "Ari", half)).status, 200);

  clock.now = until + minute;
  const closed = {
    status: 410,
    body: { error: "Assignment closed. The last date has passed." },
  };
  assert.deepEqual(await post("task", { id }), closed);
  assert.deepEqual(await submit(id, "Bo", right), closed);
  assert.deepEqual(await submit(id, "Bo", "nonsense"), closed);
  assert.deepEqual(
    await submit(id, "Bo", right, { attemptId: undefined }),
    closed,
  );
  assert.equal((await reports()).length, 1);
  assert.deepEqual(await task(id), {
    id,
    title: quiz.title,
    until,
    closed: true,
    older: false,
    table: [{ name: "Ari", score: 1000, attempts: 1 }],
  });
});

test("an answer that was saved in time gets its score after the last date", async (t) => {
  const { clock, host, assign, submit, task, reports, restart } =
    await serve(t);
  const id = await assign();
  await host("lastDate", { id, until });
  clock.now = until - minute;
  const attempt = { attemptId: "a".repeat(32) };
  assert.equal((await submit(id, "Ari", half, attempt)).status, 200);
  // The reply got lost. The phone tries again until it hears something.
  clock.now = until + minute;
  await restart();
  const again = await submit(id, "Ari", half, attempt);
  assert.deepEqual(again, { status: 200, body: { score: 1000 } });
  // The same attempt cannot carry other answers, and nothing was added.
  assert.equal((await submit(id, "Ari", right, attempt)).status, 409);
  assert.equal((await submit(id, "Ari", half)).status, 410);
  assert.deepEqual((await task(id)).table, [
    { name: "Ari", score: 1000, attempts: 1 },
  ]);
  assert.equal((await reports()).length, 1);
});

test("the host can move the last date, remove it and close at once", async (t) => {
  const { clock, host, post, assign, task, restart } = await serve(t);
  const id = await assign();
  const other = await assign();
  const open = async () => (await post("task", { id })).status === 200;
  await host("lastDate", { id, until });
  clock.now = until + minute;
  assert.equal(await open(), false);
  await host("lastDate", { id, until: until + 2 * minute });
  assert.equal(await open(), true);
  await restart();
  assert.equal((await task(id)).until, until + 2 * minute);
  clock.now += 2 * minute;
  assert.equal(await open(), false);
  await host("lastDate", { id, until: null });
  assert.equal(await open(), true);
  assert.equal((await task(id)).until, undefined);
  await host("lastDate", { id, until: clock.now - minute });
  assert.equal(await open(), false, "a time that has passed closes it");
  assert.equal((await post("task", { id: other })).status, 200);
});

test("a last date that is no moment changes nothing", async (t) => {
  const { host, asHost, post, assign, task } = await serve(t);
  const id = await assign();
  await host("lastDate", { id, until });
  for (const body of [
    { id },
    ...["2027-01-01", "", 1.5, 8.64e15 + 2, -8.64e15 - 2, true, {}].map(
      (wrong) => ({ id, until: wrong }),
    ),
  ]) {
    const { status, body: reply } = await asHost("lastDate", body);
    assert.equal(status, 400, JSON.stringify(body));
    assert.match(reply.error, /last date/i);
  }
  assert.equal((await asHost("lastDate", { id: "gone", until })).status, 404);
  assert.equal((await post("lastDate", { id, until: null })).status, 403);
  assert.equal((await task(id)).until, until);
});

test("a name that nobody can see gets no row", async (t) => {
  const { assign, submit, task, reports } = await serve(t);
  const id = await assign();
  for (const name of ["", "  ", invisible, " " + invisible + " "])
    assert.equal((await submit(id, name, right)).status, 400);
  assert.deepEqual((await task(id)).table, []);
  assert.equal((await reports()).length, 0);
});

test("a phone never learns who else answered, how well, or the right answers", async (t) => {
  const { clock, host, post, assign, submit, task } = await serve(t);
  const id = await assign();
  await host("lastDate", { id, until });
  await submit(id, "Ari", half);
  const { body } = await post("task", { id });
  assert.deepEqual(Object.keys(body).sort(), [
    "id",
    "music",
    "questions",
    "theme",
    "title",
    "until",
  ]);
  for (const { correct } of body.questions) assert.deepEqual(correct, []);
  const seen = [body, (await submit(id, "Bo", right)).body];
  clock.now = until;
  seen.push((await post("task", { id })).body);
  seen.push((await submit(id, "Cy", right)).body);
  assert.doesNotMatch(JSON.stringify(seen), /Ari|table|attempts|1000/);
  assert.equal((await task(id)).table.length, 2);
});

const sessions = (t: TestContext, dir: string) => {
  const db = new DatabaseSync(join(dir, "sessions.sqlite"));
  t.after(() => db.close());
  return db;
};

test("an answer is in the table, in the reports and safe to repeat, or in none of them", async (t) => {
  const { dir, assign, submit, task, reports } = await serve(t);
  const db = sessions(t, dir);
  const id = await assign();
  for (const table of [
    "reports",
    "assignment_attempts",
    "submission_receipts",
  ]) {
    db.exec(
      `CREATE TRIGGER fail_save BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'disk full'); END`,
    );
    assert.equal((await submit(id, "Ari", right)).status, 500, table);
    db.exec("DROP TRIGGER fail_save");
    assert.deepEqual((await task(id)).table, [], table);
    assert.equal((await reports()).length, 0, table);
    const receipts = "SELECT count(*) AS n FROM submission_receipts";
    assert.equal(db.prepare(receipts).get()?.n, 0, table);
  }
  assert.equal((await submit(id, "Ari", right)).status, 200);
  assert.equal((await task(id)).table.length, 1);
});

test("closing an assignment takes its table and date along and leaves the reports", async (t) => {
  const { dir, host, post, assign, submit, task, library } = await serve(t);
  const db = sessions(t, dir);
  const id = await assign();
  const other = await assign();
  for (const each of [id, other]) {
    await host("lastDate", { id: each, until });
    await submit(each, "Ari", right);
  }
  await host("stop", { id });
  const { tasks, reports } = await library();
  assert.deepEqual(
    tasks.map((t: { id: string }) => t.id),
    [other],
  );
  assert.equal(reports.length, 2);
  assert.equal((await task(other)).table.length, 1);
  for (const table of ["assignment_attempts", "assignment_details"])
    assert.deepEqual(
      db
        .prepare(`SELECT task FROM ${table}`)
        .all()
        .map(({ task }) => task),
      [other],
    );
  const closed = { status: 404, body: { error: "Assignment closed." } };
  assert.deepEqual(await post("task", { id }), closed);
  assert.deepEqual(await submit(id, "Bo", right), closed);
});

// The tables of version 1.1, with an assignment that one person has answered.
function oldFolder() {
  const dir = mkdtempSync(join(tmpdir(), "quiz-old-assignment-"));
  const db = new DatabaseSync(join(dir, "sessions.sqlite"));
  db.exec(`CREATE TABLE reports(body TEXT);
    CREATE TABLE tasks(id TEXT PRIMARY KEY, body TEXT);
    CREATE TABLE submission_receipts (
      task TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      attempt TEXT NOT NULL, fingerprint TEXT NOT NULL, score INTEGER NOT NULL,
      PRIMARY KEY (task, attempt)
    );
    PRAGMA user_version=1`);
  const { questions } = quiz;
  const report: Report = {
    title: "Assignment · Draft",
    date: "2026-12-20T20:10:00.000Z",
    ranks: [{ name: "Ari", score: 2000 }],
    rounds: questions.map((question) => ({
      question,
      participants: 1,
      results: [{ name: "Ari", answer: [0], points: 1000 }],
    })),
  };
  db.prepare("INSERT INTO tasks VALUES ('old',?)").run(JSON.stringify(quiz));
  db.prepare("INSERT INTO reports VALUES (?)").run(JSON.stringify(report));
  db.prepare("INSERT INTO submission_receipts VALUES ('old',?,?,2000)").run(
    "a".repeat(32),
    createHash("sha256")
      .update(JSON.stringify(["Ari", right]))
      .digest("hex"),
  );
  db.close();
  return { dir, report };
}

test("an assignment from an earlier version goes on, and says that its table can lack answers", async (t) => {
  const { dir, report } = oldFolder();
  const room = await serve(t, dir);
  const { clock, host, post, assign, submit, task, library, restart } = room;
  const { tasks, reports } = await library();
  const old = {
    id: "old",
    title: quiz.title,
    closed: false,
    older: true,
    table: [],
  };
  assert.deepEqual(tasks, [old]);
  assert.deepEqual(await host("report", { id: reports[0].id }), report);
  assert.equal((await post("task", { id: "old" })).status, 200);
  // The retry of an attempt from before the update is still the same attempt.
  const again = { attemptId: "a".repeat(32) };
  const repeated = await submit("old", "Ari", right, again);
  assert.deepEqual(repeated.body, { score: 2000 });
  await submit("old", "Bo", half);
  await host("lastDate", { id: "old", until });
  const id = await assign();
  for (let i = 0; i < 2; i++) {
    const table = [{ name: "Bo", score: 1000, attempts: 1 }];
    assert.deepEqual(await task("old"), { ...old, until, table });
    assert.equal((await task(id)).older, false);
    assert.equal((await room.reports()).length, 2);
    await restart();
  }
  clock.now = until;
  assert.equal((await submit("old", "Cy", right)).status, 410);
  assert.equal((await submit("old", "Ari", right, again)).status, 200);
});

test("the earlier version can still use the folder after a rollback", async (t) => {
  const { dir } = oldFolder();
  const { host, assign, submit, task, restart } = await serve(t, dir);
  const id = await assign();
  await submit(id, "Ari", right);
  // How version 1.1 adds an assignment and closes one.
  const db = sessions(t, dir);
  db.prepare("INSERT INTO tasks VALUES (?,?)").run(
    "between",
    JSON.stringify(quiz),
  );
  db.prepare("DELETE FROM tasks WHERE id=?").run("old");
  await restart();
  assert.equal(await task("old"), undefined);
  assert.equal((await task("between")).older, true);
  assert.equal((await task(id)).older, false);
  assert.equal((await task(id)).table.length, 1);
  await host("lastDate", { id: "between", until });
  assert.equal((await task("between")).until, until);
});
