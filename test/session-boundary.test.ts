import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createApi } from "../src/api.ts";
import { composeIdentity } from "../src/identity.ts";
import { starters } from "../src/starter.ts";
import {
  localSessions,
  scopedSessions,
  type SessionStorage,
} from "../src/submissions.ts";
import type { AsyncQuizStorage } from "../src/store.ts";
import { draft, question } from "./evening.ts";

const unused = () => {
  throw Error("unexpected storage operation");
};
const emptySessions: SessionStorage = {
  assignment: unused,
  submit: unused,
  add: unused,
  setLastDate: unused,
  stop: unused,
  report: unused,
  library: unused,
};
const emptyQuizzes: AsyncQuizStorage = {
  get: unused,
  cover: unused,
  list: unused,
  legacyList: unused,
  saveIfVersion: unused,
  deleteIfVersion: unused,
};
function testApi(sessions: SessionStorage, now = () => 0) {
  return createApi({
    hostSessions: sessions,
    guestSessions: sessions,
    store: emptyQuizzes,
    hosts: new Set(),
    secret: "secret",
    port: () => 0,
    now,
    identity: {
      profile: "local",
      allowsOrigin: () => true,
      identify: () => ({ profile: "local", role: "host" }),
    },
  });
}

function assignmentStorage(t: import("node:test").TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE tasks(id TEXT PRIMARY KEY, body TEXT); CREATE TABLE reports(body TEXT)",
  );
  const codec = { encode: JSON.stringify, decode: JSON.parse };
  return localSessions(db, codec, (report) => {
    db.prepare("INSERT INTO reports VALUES (?)").run(JSON.stringify(report));
  });
}

const submitCall = {
  id: "task",
  token: "",
  laptop: false,
  body: { name: "Ari", answers: [[0]], attemptId: "a".repeat(32) },
};

test("a submission uses a deadline extended while its snapshot was in flight", async (t) => {
  const sessions = assignmentStorage(t);
  await sessions.add("task", draft({ questions: [question()] }));
  await sessions.setLastDate("task", 10);
  let now = 9;
  const read = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const api = testApi(
    {
      ...sessions,
      async assignment(id) {
        const snapshot = await sessions.assignment(id);
        read.resolve();
        await resume.promise;
        return snapshot;
      },
    },
    () => now,
  );
  const pending = api("submit", submitCall);
  await read.promise;
  await sessions.setLastDate("task", 20);
  now = 10;
  resume.resolve();
  assert.equal((await pending).status, 200);
  assert.equal((await sessions.library(now)).reports.length, 1);
});

test("a delayed write checks the clock when it can save the attempt", async (t) => {
  const sessions = assignmentStorage(t);
  await sessions.add("task", draft({ questions: [question()] }));
  await sessions.setLastDate("task", 10);
  let now = 9;
  const ready = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const api = testApi(
    {
      ...sessions,
      async submit(...args) {
        ready.resolve();
        await resume.promise;
        return sessions.submit(...args);
      },
    },
    () => now,
  );
  const pending = api("submit", submitCall);
  await ready.promise;
  now = 10;
  resume.resolve();
  assert.equal((await pending).status, 410);
  const library = await sessions.library(now);
  assert.deepEqual(library.reports, []);
  assert.deepEqual(library.tasks[0].table, []);
});

// A domain adapter has no SQLite connection or snapshot codec.
test("assignment reads wait for a domain storage adapter", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const quiz = starters[0];
  const sessions: SessionStorage = {
    ...emptySessions,
    async assignment(id: string) {
      await gate;
      return id === "task" ? { quiz, until: undefined } : undefined;
    },
  };
  const api = testApi(sessions);
  const pending = api("task", {
    id: "task",
    body: {},
    token: "",
    laptop: false,
  });
  release();
  const result = await pending;
  assert.equal(result.status, 200);
  assert.deepEqual(
    (result.body as typeof quiz).questions.map((q) => q.correct),
    quiz.questions.map(() => []),
  );
});

test("delayed submission retries keep one report and reject changed answers", async () => {
  const quiz = draft({ questions: [question()] });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const receipts = new Map<string, { fingerprint: string; score: number }>();
  const reports: unknown[] = [];
  const sessions = delayedSessions(quiz, gate, receipts, reports);
  const api = testApi({ ...emptySessions, ...sessions });
  const submit = (answer: number) =>
    api("submit", {
      id: "task",
      token: "",
      laptop: false,
      body: { name: "Ari", answers: [[answer]], attemptId: "a".repeat(32) },
    });
  const first = submit(0);
  const competing = submit(1);
  await sessions.ready;
  assert.equal(reports.length, 0);
  release();
  await assert.rejects(first, /lost reply/);
  assert.equal((await competing).status, 409);
  assert.equal((await submit(0)).status, 200);
  assert.equal(reports.length, 1);
});

function delayedSessions(
  quiz: import("../src/types.ts").Quiz,
  gate: Promise<void>,
  receipts: Map<string, { fingerprint: string; score: number }>,
  reports: unknown[],
) {
  let arrived!: () => void;
  const ready = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  let loseReply = true;
  return {
    ready,
    calls: 0,
    async assignment(id: string) {
      return id === "task" ? { quiz, until: undefined } : undefined;
    },
    async submit(
      _id: string,
      attempt: string | undefined,
      report: import("../src/types.ts").Report | undefined,
    ) {
      assert.ok(report);
      if (++this.calls === 2) arrived();
      await gate;
      const fingerprint = JSON.stringify([
        report.ranks[0].name,
        report.rounds.map((r) => r.results[0].answer),
      ]);
      const prior = receipts.get(attempt ?? "");
      if (prior) return prior.fingerprint === fingerprint ? prior.score : null;
      const score = report.ranks[0].score;
      receipts.set(attempt ?? "", { fingerprint, score });
      reports.push(structuredClone(report));
      if (loseReply) {
        loseReply = false;
        throw Error("lost reply");
      }
      return score;
    },
  };
}

test("local submission rechecks closure and deletion before saving", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE tasks(id TEXT PRIMARY KEY, body TEXT); CREATE TABLE reports(body TEXT)",
  );
  const codec = { encode: JSON.stringify, decode: JSON.parse };
  const sessions = localSessions(db, codec, (report) => {
    db.prepare("INSERT INTO reports VALUES (?)").run(JSON.stringify(report));
  });
  const quiz = draft({ questions: [question()] });
  await sessions.add("task", quiz);
  await sessions.setLastDate("task", 10);
  const report: import("../src/types.ts").Report = {
    title: "Assignment",
    date: "2027-01-01",
    ranks: [{ name: "Ari", score: 1000 }],
    rounds: [
      {
        question: quiz.questions[0],
        participants: 1,
        results: [{ name: "Ari", answer: [0], points: 1000 }],
      },
    ],
  };
  assert.equal(await sessions.submit("task", "a", report, () => 10), "closed");
  assert.equal(await sessions.submit("task", "a", report, () => 9), 1000);
  assert.equal(await sessions.submit("task", "a", report, () => 10), 1000);
  await sessions.stop("task");
  assert.equal(await sessions.submit("task", "b", report, () => 9), "missing");
  db.prepare("INSERT INTO tasks VALUES (?, ?)").run("damaged", "bad json");
  db.prepare("INSERT INTO assignment_details (task, until) VALUES (?, ?)").run(
    "damaged",
    10,
  );
  assert.equal(await sessions.assignment("damaged", () => 10), "closed");
  await assert.rejects(sessions.assignment("damaged", () => 9));
  assert.equal(db.prepare("SELECT count(*) AS n FROM reports").get()?.n, 1);
});

test("report lookup uses the domain adapter and handles a missing report", async () => {
  const report: import("../src/types.ts").Report = {
    title: "Sample",
    date: "2027-01-01",
    ranks: [],
    rounds: [],
  };
  const api = testApi({
    ...emptySessions,
    async report(id) {
      return id === "1" ? report : undefined;
    },
  });
  const call = (id: string) =>
    api("report", { id, body: {}, token: "secret", laptop: true });
  assert.deepEqual((await call("1")).body, report);
  assert.equal((await call("missing")).status, 404);
});

test("assignment creation rolls back a failed details write and can be retried", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE tasks(id TEXT PRIMARY KEY, body TEXT); CREATE TABLE reports(body TEXT)",
  );
  const sessions = localSessions(
    db,
    { encode: JSON.stringify, decode: JSON.parse },
    () => {},
  );
  const quiz = draft({ questions: [question()] });
  db.exec(
    "CREATE TRIGGER fail_details BEFORE INSERT ON assignment_details BEGIN SELECT RAISE(ABORT, 'details failed'); END",
  );
  await assert.rejects(sessions.add("task", quiz), /details failed/);
  assert.equal(await sessions.assignment("task"), undefined);
  assert.deepEqual((await sessions.library(0)).tasks, []);
  db.exec("DROP TRIGGER fail_details");
  await sessions.add("task", quiz);
  assert.deepEqual(await sessions.assignment("task"), {
    quiz,
    until: undefined,
  });
  assert.equal((await sessions.library(0)).tasks.length, 1);
});

test("host and guest session operations use their separately supplied adapters", async (t) => {
  const host = assignmentStorage(t);
  const guest = assignmentStorage(t);
  await host.add(
    "host-task",
    draft({ title: "Host", questions: [question()] }),
  );
  await guest.add(
    "guest-task",
    draft({ title: "Guest", questions: [question()] }),
  );
  const hosts = new Set(["paired"]);
  const api = createApi({
    hostSessions: host,
    guestSessions: guest,
    store: { ...emptyQuizzes, list: async () => [] },
    hosts,
    identity: composeIdentity({ profile: "local", hosts }),
    secret: "laptop",
    port: () => 0,
    now: () => 0,
  });
  const call = (id: string, token = "") => ({
    id,
    token,
    laptop: false,
    body: { summaries: true },
  });
  assert.equal((await api("library", call(""))).status, 403);
  const shelf = await api("library", call("", "paired"));
  assert.deepEqual(
    (shelf.body as any).tasks.map(({ id }: { id: string }) => id),
    ["host-task"],
  );
  assert.equal((await api("task", call("host-task"))).status, 404);
  assert.equal((await api("task", call("guest-task"))).status, 200);
  assert.equal((await api("stop", call("host-task", "paired"))).status, 200);
  assert.ok(await guest.assignment("guest-task"));
});

function scopedApis(db: DatabaseSync, now: () => number) {
  const codec = { encode: JSON.stringify, decode: JSON.parse };
  const scoped = scopedSessions(db, codec);
  function forOwner(owner: string) {
    const hosts = new Set([owner]);
    const api = createApi({
      hostSessions: scoped.host(owner),
      guestSessions: scoped.guest,
      store: {
        ...emptyQuizzes,
        list: async () => [],
        get: async () => draft({ title: owner, questions: [question()] }),
      },
      hosts,
      secret: owner,
      identity: composeIdentity({ profile: "local", hosts }),
      port: () => 0,
      now,
    });
    return (
      action: string,
      id = "",
      body: Record<string, unknown> = {},
      token = owner,
    ) => api(action, { id, body, token, laptop: false });
  }
  return { a: forOwner("owner-a"), b: forOwner("owner-b") };
}

test("scoped APIs bind guest receipts, attempts and reports to the link owner", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE tasks(id TEXT PRIMARY KEY, body TEXT); CREATE TABLE reports(body TEXT)",
  );
  const codec = { encode: JSON.stringify, decode: JSON.parse };
  const legacy = localSessions(db, codec, () => {});
  await legacy.add("legacy", draft({ questions: [question()] }));
  let now = 1;
  const { a, b } = scopedApis(db, () => now);
  const id = (await a("assign", "quiz")).body as { id: string };
  const other = (await b("assign", "quiz")).body as { id: string };
  assert.equal((await b("task", "legacy", {}, "")).status, 404);
  assert.ok(await legacy.assignment("legacy"));
  assert.equal(await legacy.assignment(id.id), undefined);
  const task = await b("task", id.id, {}, "");
  assert.equal((task.body as { title: string }).title, "owner-a");
  assert.deepEqual(
    (task.body as { questions: { correct: unknown }[] }).questions[0].correct,
    [],
  );
  assert.equal((await b("lastDate", id.id, { until: 10 })).status, 404);
  assert.equal((await b("stop", id.id)).status, 200);
  const submission = { ...submitCall.body };
  const saved = await b("submit", id.id, submission, "");
  assert.equal(saved.status, 200);
  assert.equal((await a("submit", other.id, submission, "")).status, 200);
  assert.equal((await a("lastDate", id.id, { until: 10 })).status, 200);
  now = 10;
  assert.equal((await b("task", id.id, {}, "")).status, 410);
  assert.deepEqual(await b("submit", id.id, submission, ""), saved);
  assert.equal(
    (await b("submit", id.id, { ...submission, name: "Changed" }, "")).status,
    409,
  );
  assert.equal(
    (await b("submit", id.id, { ...submission, attemptId: "b".repeat(32) }, ""))
      .status,
    410,
  );
  const shelf = (await a("library", "", { summaries: true })).body as {
    tasks: { id: string; table: unknown[] }[];
    reports: { id: string; title: string }[];
  };
  assert.deepEqual(
    shelf.tasks.map(({ id, table }) => [id, table.length]),
    [[id.id, 1]],
  );
  assert.deepEqual(
    shelf.reports.map(({ title }) => title),
    ["Assignment · owner-a"],
  );
  assert.equal((await b("report", shelf.reports[0].id)).status, 404);
  assert.equal((await a("report", shelf.reports[0].id)).status, 200);
  await a("stop", id.id);
  assert.equal((await b("task", id.id, {}, "")).status, 404);
  assert.equal((await a("report", shelf.reports[0].id)).status, 200);
});

test("a rejected scoped report rolls back its attempt and receipt", async () => {
  using db = new DatabaseSync(":memory:");
  const { a, b } = scopedApis(db, () => 1);
  const { id } = (await a("assign", "quiz")).body as { id: string };
  const { id: other } = (await b("assign", "quiz")).body as { id: string };
  const submission = submitCall.body;
  assert.equal((await b("submit", other, submission, "")).status, 200);
  db.exec(`CREATE TRIGGER reject_scoped_report BEFORE INSERT ON scoped_reports
    WHEN NEW.owner='owner-a' BEGIN SELECT RAISE(ABORT, 'report rejected'); END`);
  await assert.rejects(b("submit", id, submission, ""), /report rejected/);
  const before = (await a("library", "", { summaries: true })).body as {
    tasks: { table: unknown[] }[];
    reports: unknown[];
  };
  assert.deepEqual([before.tasks[0].table, before.reports], [[], []]);
  db.exec("DROP TRIGGER reject_scoped_report");
  assert.equal(
    (await b("submit", id, { ...submission, name: "Retry" }, "")).status,
    200,
  );
  const after = (await a("library", "", { summaries: true }))
    .body as typeof before;
  assert.equal(after.tasks[0].table.length, 1);
  assert.equal(after.reports.length, 1);
});
