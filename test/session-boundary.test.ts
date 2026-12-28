import test from "node:test";
import assert from "node:assert/strict";
import { createApi } from "../src/api.ts";
import { starters } from "../src/starter.ts";
import type { SessionStorage } from "../src/submissions.ts";
import type { AsyncQuizStorage } from "../src/store.ts";

const unused = () => {
  throw Error("unexpected storage operation");
};
const emptySessions: SessionStorage = {
  assignment: unused,
  isSaved: unused,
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
function testApi(sessions: SessionStorage) {
  return createApi({
    sessions,
    store: emptyQuizzes,
    hosts: new Set(),
    secret: "secret",
    port: () => 0,
    now: () => 0,
    identity: {
      profile: "local",
      allowsOrigin: () => true,
      identify: () => ({ profile: "local", role: "host" }),
    },
  });
}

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
  const { draft, question } = await import("./evening.ts");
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
    async isSaved(_id: string, attempt?: string) {
      return receipts.has(attempt ?? "");
    },
    async submit(
      _id: string,
      attempt: string | undefined,
      report: import("../src/types.ts").Report,
    ) {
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
  const { DatabaseSync } = await import("node:sqlite");
  const { localSessions } = await import("../src/submissions.ts");
  const { draft, question } = await import("./evening.ts");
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
  assert.equal(await sessions.submit("task", "a", report, 10), "closed");
  assert.equal(await sessions.submit("task", "a", report, 9), 1000);
  assert.equal(await sessions.submit("task", "a", report, 10), 1000);
  await sessions.stop("task");
  assert.equal(await sessions.submit("task", "b", report, 9), "missing");
  db.prepare("INSERT INTO tasks VALUES (?, ?)").run("damaged", "bad json");
  db.prepare("INSERT INTO assignment_details (task, until) VALUES (?, ?)").run(
    "damaged",
    10,
  );
  assert.equal(await sessions.assignment("damaged", 10), "closed");
  await assert.rejects(sessions.assignment("damaged", 9));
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
