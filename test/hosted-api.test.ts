import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { createApi, createHostedApi } from "../src/api.ts";
import { hostedHttpHandler } from "../src/hostedHttp.ts";
import {
  composeIdentity,
  type AccountId,
  type HostedSession,
  type RoomId,
} from "../src/identity.ts";
import {
  asyncQuizStorage,
  OwnerScopedStore,
  Store,
  type AsyncQuizStorage,
} from "../src/store.ts";
import {
  localSessions,
  scopedSessions,
  type HostSessions,
} from "../src/submissions.ts";
import { ownerScopedReports } from "../src/liveReportStorage.ts";
import type { Quiz, Report } from "../src/types.ts";
import { draft, question } from "./evening.ts";

const origin = "https://quiz.example";
const unused = () => {
  throw Error("unexpected adapter call");
};
const quiz = (title: string) =>
  draft({ id: "shared", title, questions: [question()] });

function ownerFixture(name: string, seed?: Quiz) {
  const quizzes = new Map(seed ? [[seed.id, seed]] : []);
  const tasks = new Map<string, Quiz>();
  const report: Report = {
    title: name,
    date: "2025-01-01",
    ranks: [],
    rounds: [],
  };
  const store: AsyncQuizStorage = {
    get: async (id) => quizzes.get(id),
    list: unused,
    legacyList: async () => [...quizzes.values()],
    cover: unused,
    deleteIfVersion: unused,
    async saveIfVersion(value) {
      quizzes.set(value.id, value);
      return { version: "synthetic", stamp: "synthetic" };
    },
  };
  const hostSessions: HostSessions = {
    async add(id, quiz) {
      tasks.set(id, quiz);
    },
    setLastDate: unused,
    stop: unused,
    report: async (id) => (id === name ? report : undefined),
    library: async () => ({ tasks: [], reports: [report], warnings: [] }),
  };
  return { store, hostSessions, tasks };
}

function syntheticIdentity(now = () => 1) {
  const host = (name: string) => ({
    role: "host" as const,
    account: name as AccountId,
  });
  const sessions = new Map<string, HostedSession>([
    ["a", { principal: host("a"), expiresAt: 2, revoked: false }],
    ["b", { principal: host("b"), expiresAt: 2, revoked: false }],
    ["expired", { principal: host("a"), expiresAt: 1, revoked: false }],
    ["revoked", { principal: host("a"), expiresAt: 2, revoked: true }],
    [
      "display",
      {
        principal: { role: "display", room: "room" as RoomId },
        expiresAt: 2,
        revoked: false,
      },
    ],
  ]);
  return composeIdentity({
    profile: "hosted",
    origins: [origin],
    now,
    async resolve(credential) {
      if (credential === "unavailable") throw Error("authority unavailable");
      return sessions.get(credential);
    },
  });
}

function fixture() {
  const a = ownerFixture("a");
  const b = ownerFixture("b", quiz("B"));
  const owners = new Map([
    ["a", a],
    ["b", b],
  ]);
  const selected: AccountId[] = [];
  const call = createHostedApi({
    identity: syntheticIdentity(),
    now: () => 1,
    async ownerData(owner) {
      selected.push(owner);
      return owners.get(owner);
    },
    guestSessions: {
      async assignment(id) {
        const found = a.tasks.get(id) ?? b.tasks.get(id);
        return found && { quiz: found, until: undefined };
      },
      async submit() {
        return 1000;
      },
    },
  });
  return { call, selected };
}

test("hosted actions bind both adapters to the verified owner", async () => {
  const { call } = fixture();
  const request = {
    origin,
    credential: "a",
    id: "shared",
    body: { owner: "b" },
    owner: "b",
  };
  assert.equal((await call("quiz", request)).status, 404);
  assert.equal(
    (await call("save", { ...request, body: { quiz: quiz("A"), owner: "b" } }))
      .status,
    200,
  );
  const read = await call("quiz", { ...request, credential: "b" });
  assert.equal((read.body as { quiz: Quiz }).quiz.title, "B");
  const library = await call("library", request);
  assert.equal(library.status, 200);
  const shelf = library.body as { quizzes: Quiz[]; reports: Report[] };
  assert.deepEqual(
    shelf.quizzes.map(({ title }) => title),
    ["A"],
  );
  assert.deepEqual(
    shelf.reports.map(({ title }) => title),
    ["a"],
  );
  for (const local of ["laptop", "port", "addresses"])
    assert.equal(Object.hasOwn(shelf, local), false);
  assert.equal((await call("report", { ...request, id: "b" })).status, 404);
  assert.equal((await call("report", { ...request, id: "a" })).status, 200);
  const assigned = await call("assign", request);
  assert.equal(assigned.status, 200);
  const { id } = assigned.body as { id: string };
  const task = await call("task", { origin, id, body: { owner: "b" } });
  assert.equal(task.status, 200);
  const view = task.body as Quiz;
  assert.equal(view.title, "A");
  assert.deepEqual(view.questions[0].correct, []);
  assert.equal(
    (
      await call("submit", {
        origin,
        id,
        body: { name: "Guest", answers: [[0]] },
      })
    ).status,
    200,
  );
});

function assignmentImage(name: string) {
  return (
    "data:image/png;base64," +
    Buffer.concat([
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
        "base64",
      ),
      Buffer.from(name),
    ]).toString("base64")
  );
}

async function hostedImageRequest(
  handle: ReturnType<typeof hostedHttpHandler>,
  action: string,
  body: object,
  credential?: string,
) {
  const response = await handle(
    new Request(origin + "/api/" + action, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        ...(credential && { Authorization: "Bearer " + credential }),
      },
      body: JSON.stringify(body),
    }),
  );
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}

function assignmentImageFixture() {
  const cover = assignmentImage("cover");
  const prompt = assignmentImage("prompt");
  const choiceA = assignmentImage("choice-a");
  const choiceB = assignmentImage("choice-b");
  const reveal = assignmentImage("reveal");
  const privateImage = assignmentImage("other-owner");
  const quiz = draft({
    id: "shared",
    title: "Owner A",
    image: cover,
    questions: [
      question({
        image: prompt,
        options: [
          { text: "A", image: choiceA },
          { text: "B", image: choiceB },
        ],
        correct: [1],
        meme: { image: reveal, text: "Secret reveal", motion: "pop" },
      }),
    ],
  });
  return { quiz, prompt, choiceA, choiceB, privateImage };
}

test("hosted assignment exposes question images but not owner or reveal data", async () => {
  const { call } = fixture();
  const handle = hostedHttpHandler(call);
  const { quiz, prompt, choiceA, choiceB, privateImage } =
    assignmentImageFixture();
  await hostedImageRequest(
    handle,
    "save",
    {
      quiz,
    },
    "a",
  );
  await hostedImageRequest(
    handle,
    "save",
    {
      quiz: draft({ id: "shared", title: "Other owner", image: privateImage }),
    },
    "b",
  );
  const { id } = (await hostedImageRequest(
    handle,
    "assign",
    { id: "shared" },
    "a",
  )) as {
    id: string;
  };
  const task = (await hostedImageRequest(handle, "task", { id })) as Quiz;
  assert.equal(task.title, "Owner A");
  assert.equal(task.image, undefined);
  assert.equal(task.questions[0].image, prompt);
  assert.deepEqual(
    task.questions[0].options.map((option) => option.image).sort(),
    [choiceA, choiceB].sort(),
  );
  assert.deepEqual(task.questions[0].correct, []);
  assert.equal(task.questions[0].meme, undefined);
  assert.equal(JSON.stringify(task).includes(privateImage), false);
  assert.equal(JSON.stringify(task).includes("Other owner"), false);
});

test("hosted API fails closed and does not offer local actions", async () => {
  const { call, selected } = fixture();
  const request = { origin, id: "shared", body: { owner: "a" } };
  for (const credential of [
    undefined,
    "",
    "invalid",
    "expired",
    "revoked",
    "display",
    "unavailable",
  ])
    assert.equal(
      (await call("library", { ...request, credential })).status,
      403,
    );
  for (const source of [undefined, "https://elsewhere.example"]) {
    assert.equal(
      (await call("library", { ...request, origin: source, credential: "a" }))
        .status,
      403,
    );
    assert.equal(
      (await call("task", { ...request, origin: source })).status,
      403,
    );
  }
  assert.equal(
    (await call("task", { ...request, credential: "revoked" })).status,
    403,
  );
  assert.deepEqual(selected, []);
  for (const name of ["pair", "redeem", "bootstrap", "network", "generate"])
    assert.equal(
      (await call(name, { ...request, credential: "a" })).status,
      404,
    );
});

test("local pairing still grants host actions and keeps local library metadata", async () => {
  const { store, hostSessions } = ownerFixture("local", quiz("Local"));
  const hosts = new Set(["laptop-secret"]);
  const api = createApi({
    store,
    hostSessions,
    guestSessions: { assignment: unused, submit: unused },
    identity: composeIdentity({ profile: "local", hosts }),
    hosts,
    secret: "laptop-secret",
    now: () => 1,
    port: () => 1234,
  });
  const guest = { id: "", laptop: false, token: "", body: {} };
  assert.equal((await api("library", guest)).status, 403);
  const laptop = { ...guest, laptop: true, token: "laptop-secret" };
  const pair = await api("pair", laptop);
  assert.equal(pair.status, 200);
  const redemption = await api("redeem", {
    ...guest,
    body: pair.body as { key: string },
  });
  assert.equal(redemption.status, 200);
  const { token } = redemption.body as { token: string };
  const answer = await api("library", { ...guest, token });
  assert.equal(answer.status, 200);
  assert.equal((answer.body as { laptop: boolean }).laptop, false);
  assert.equal((answer.body as { port: number }).port, 1234);
});

async function sqliteFixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "quiz-hosted-api-"));
  const db = new DatabaseSync(":memory:");
  const local = new Store(directory);
  const a = new OwnerScopedStore(directory, "a");
  const b = new OwnerScopedStore(directory, "b");
  t.after(() => {
    db.close();
    for (const store of [a, b, local]) store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  db.exec(
    "CREATE TABLE tasks(id TEXT PRIMARY KEY, body TEXT); CREATE TABLE reports(body TEXT)",
  );
  const localQuiz = quiz("Local only");
  local.save(localQuiz);
  const legacy = localSessions(db, local, unused);
  await legacy.add("legacy-link", localQuiz);
  const scoped = scopedSessions(db, local);
  const owners = new Map([
    ["a", a],
    ["b", b],
  ]);
  const api = createHostedApi({
    identity: syntheticIdentity(),
    now: () => 1,
    guestSessions: scoped.guest,
    async ownerData(account) {
      const store = owners.get(account);
      if (store)
        return {
          store: asyncQuizStorage(store),
          hostSessions: scoped.host(account),
        };
    },
  });
  const call = (action: string, credential?: string, id = "", body = {}) =>
    api(action, { origin, credential, id, body });
  const ok = async (reply: ReturnType<typeof call>) => {
    const result = await reply;
    assert.equal(result.status, 200);
    return result.body;
  };
  return {
    call,
    ok,
    directory,
    legacy,
    local,
    db,
    handle: hostedHttpHandler(api),
    live: (owner: string) => ownerScopedReports(db, local, owner),
  };
}

type Shelf = {
  quizzes: Quiz[];
  tasks: { id: string; table: unknown[] }[];
  reports: { id: string; title: string; date: string }[];
  warnings: string[];
};

function hostedShelf(body: unknown) {
  const shelf = body as Shelf;
  for (const field of ["port", "addresses", "laptop"])
    assert.equal(Object.hasOwn(shelf, field), false);
  return shelf;
}

test("hosted HTTP serves the assigned owner's persisted images without answer data", async (t) => {
  const { handle } = await sqliteFixture(t);
  const { quiz, prompt, choiceA, choiceB, privateImage } =
    assignmentImageFixture();
  await hostedImageRequest(handle, "save", { quiz }, "a");
  await hostedImageRequest(
    handle,
    "save",
    {
      quiz: draft({ id: "shared", title: "Other owner", image: privateImage }),
    },
    "b",
  );
  const { id } = (await hostedImageRequest(
    handle,
    "assign",
    { id: "shared" },
    "a",
  )) as { id: string };
  const task = (await hostedImageRequest(handle, "task", { id })) as Quiz;
  assert.equal(task.title, "Owner A");
  assert.equal(task.image, undefined);
  assert.equal(task.questions[0].image, prompt);
  assert.deepEqual(
    task.questions[0].options.map((option) => option.image).sort(),
    [choiceA, choiceB].sort(),
  );
  assert.deepEqual(task.questions[0].correct, []);
  assert.equal(task.questions[0].meme, undefined);
  assert.equal(JSON.stringify(task).includes(privateImage), false);
});

test("hosted API composes scoped SQLite quizzes, guest assignments and host reports", async (t) => {
  const { call, ok, legacy, local } = await sqliteFixture(t);
  const assigned = new Map<string, string>();
  for (const owner of ["a", "b"]) {
    await ok(
      call("save", owner, "shared", { quiz: quiz(owner), owner: "local" }),
    );
    const { quiz: stored } = (await ok(call("quiz", owner, "shared"))) as {
      quiz: Quiz;
    };
    assert.equal(stored.title, owner);
    const { id } = (await ok(call("assign", owner, "shared"))) as {
      id: string;
    };
    assigned.set(owner, id);
    const task = (await ok(call("task", undefined, id))) as Quiz;
    assert.equal(task.title, owner);
    assert.deepEqual(task.questions[0].correct, []);
    const answer = { name: "Guest", answers: [[0]], attemptId: "a".repeat(32) };
    const receipt = await ok(call("submit", undefined, id, answer));
    assert.deepEqual(receipt, { score: 1000 });
    assert.deepEqual(await ok(call("submit", undefined, id, answer)), receipt);
    assert.equal(
      (await call("submit", undefined, id, { ...answer, name: "Changed" }))
        .status,
      409,
    );
  }
  const aLink = assigned.get("a")!;
  assert.equal((await call("lastDate", "b", aLink, { until: 10 })).status, 404);
  await ok(call("stop", "b", aLink));
  assert.equal((await call("task", undefined, aLink)).status, 200);
  for (const [owner, id] of assigned) {
    const shelf = hostedShelf(await ok(call("library", owner)));
    assert.deepEqual(
      shelf.quizzes.map(({ title }) => title),
      [owner],
    );
    assert.deepEqual(
      shelf.tasks.map(({ id, table }) => [id, table.length]),
      [[id, 1]],
    );
    assert.deepEqual(
      shelf.reports.map(({ title }) => title),
      [`Assignment · ${owner}`],
    );
    assert.equal(
      (await call("report", owner === "a" ? "b" : "a", shelf.reports[0].id))
        .status,
      404,
    );
    await ok(call("report", owner, shelf.reports[0].id));
  }
  assert.equal((await call("task", undefined, "legacy-link")).status, 404);
  assert.ok(await legacy.assignment("legacy-link"));
  assert.equal(await legacy.assignment(aLink), undefined);
  assert.equal(local.get("shared")?.title, "Local only");
  for (const name of ["pair", "bootstrap", "redeem", "network", "generate"])
    assert.equal((await call(name, "a")).status, 404);
});

test("hosted quiz deletion preserves another owner and assignment history", async (t) => {
  const { call, ok, directory } = await sqliteFixture(t);
  for (const owner of ["a", "b"])
    await ok(call("save", owner, "shared", { quiz: quiz(owner) }));
  const { id } = (await ok(call("assign", "a", "shared"))) as { id: string };
  await ok(call("submit", undefined, id, { name: "Guest", answers: [[0]] }));
  const { version } = (await ok(call("quiz", "a", "shared"))) as { version: string };
  await ok(call("delete", "a", "shared", { version }));
  assert.equal((await call("quiz", "a", "shared")).status, 404);
  assert.equal(((await ok(call("quiz", "b", "shared"))) as { quiz: Quiz }).quiz.title, "b");
  assert.equal(((await ok(call("task", undefined, id))) as Quiz).title, "a");
  const shelf = hostedShelf(await ok(call("library", "a")));
  assert.deepEqual(shelf.tasks.map((task) => task.table.length), [1]);
  assert.deepEqual(shelf.reports.map((report) => report.title), ["Assignment · a"]);
  assert.equal((await call("report", "b", shelf.reports[0].id)).status, 404);
  assert.equal((await call("report", "a", shelf.reports[0].id)).status, 200);
  const a = new OwnerScopedStore(directory, "a");
  const b = new OwnerScopedStore(directory, "b");
  try {
    assert.equal(a.get("shared"), undefined);
    assert.equal(b.get("shared")?.title, "b");
  } finally {
    a.close();
    b.close();
  }
});

test("hosted assignments and receipts survive reopening with owner isolation", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "quiz-hosted-reopen-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "sessions.sqlite");
  function open() {
    const db = new DatabaseSync(path);
    const a = new OwnerScopedStore(directory, "a");
    const b = new OwnerScopedStore(directory, "b");
    const scoped = scopedSessions(db, a);
    const stores = new Map([["a", a], ["b", b]]);
    const api = createHostedApi({
      identity: syntheticIdentity(),
      now: () => 1,
      guestSessions: scoped.guest,
      async ownerData(owner) {
        const store = stores.get(owner);
        return store && { store: asyncQuizStorage(store), hostSessions: scoped.host(owner) };
      },
    });
    const call = (action: string, credential?: string, id = "", body = {}) =>
      api(action, { origin, credential, id, body });
    return { call, close: () => { db.close(); a.close(); b.close(); } };
  }
  const first = open();
  const links = new Map<string, string>();
  const answer = { name: "Guest", answers: [[0]], attemptId: "a".repeat(32) };
  try {
    for (const owner of ["a", "b"]) {
      assert.equal((await first.call("save", owner, "shared", { quiz: quiz(owner) })).status, 200);
      const assigned = await first.call("assign", owner, "shared");
      assert.equal(assigned.status, 200);
      const { id } = assigned.body as { id: string };
      links.set(owner, id);
      assert.equal((await first.call("submit", undefined, id, answer)).status, 200);
    }
  } finally {
    first.close();
  }
  const reopened = open();
  try {
    for (const owner of ["a", "b"]) {
      const stored = await reopened.call("quiz", owner, "shared");
      assert.equal(stored.status, 200);
      assert.equal((stored.body as { quiz: Quiz }).quiz.title, owner);
      const id = links.get(owner)!;
      assert.equal((await reopened.call("task", undefined, id)).status, 200);
      assert.equal((await reopened.call("submit", undefined, id, answer)).status, 200);
      assert.equal((await reopened.call("submit", undefined, id, { ...answer, name: "Changed" })).status, 409);
      const shelf = hostedShelf((await reopened.call("library", owner)).body);
      assert.deepEqual(shelf.tasks.map((task) => task.table.length), [1]);
      assert.deepEqual(shelf.reports.map((report) => report.title), [`Assignment · ${owner}`]);
      assert.equal((await reopened.call("report", owner === "a" ? "b" : "a", shelf.reports[0].id)).status, 404);
      assert.equal((await reopened.call("report", owner, shelf.reports[0].id)).status, 200);
    }
  } finally {
    reopened.close();
  }
});

async function seedMixedReports({
  call,
  ok,
  db,
  live,
}: Awaited<ReturnType<typeof sqliteFixture>>) {
  await ok(call("save", "a", "shared", { quiz: quiz("A") }));
  const { id: link } = (await ok(call("assign", "a", "shared"))) as {
    id: string;
  };
  await ok(call("submit", undefined, link, { name: "Guest", answers: [[0]] }));
  const initial = hostedShelf(await ok(call("library", "a")));
  const key = initial.reports[0].id.replace(/^assignment:/, "");
  const report: Report = {
    title: "A live",
    date: "2099-01-01T00:00:00.000Z",
    ranks: [],
    rounds: [],
  };
  const committed = live("a").save(report, key);
  assert.equal(committed.status, "committed");
  assert.deepEqual(live("a").save(report, key), committed);
  assert.equal(
    live("a").save({ ...report, title: "Changed" }, key).status,
    "conflict",
  );
  assert.equal(
    live("b").save({ ...report, title: "B live" }, key).status,
    "committed",
  );
  live("a").save(
    { ...report, title: "A older", date: "2000-01-01T00:00:00.000Z" },
    "older",
  );
  live("a").save(
    { ...report, title: "A tied", date: initial.reports[0].date },
    "tied",
  );
  db.prepare("INSERT INTO reports VALUES (?)").run(
    JSON.stringify({ ...report, title: "Local" }),
  );
  db.prepare("INSERT INTO scoped_reports VALUES (?,?)").run("{}", "a");
  db.prepare("INSERT INTO owner_reports VALUES (?,?,?,?)").run(
    "b",
    "bad",
    "digest",
    "{}",
  );
  return { link, key };
}

test("hosted library combines disjoint assignment and live report IDs per owner", async (t) => {
  const fixture = await sqliteFixture(t);
  const { call, ok, legacy } = fixture;
  const { link, key } = await seedMixedReports(fixture);
  const a = hostedShelf(await ok(call("library", "a")));
  const b = hostedShelf(await ok(call("library", "b")));
  assert.deepEqual(
    a.reports.map(({ title }) => title),
    ["A live", "Assignment · A", "A tied", "A older"],
  );
  assert.deepEqual(
    b.reports.map(({ title }) => title),
    ["B live"],
  );
  const [liveId, assignmentId] = a.reports.map(({ id }) => id);
  assert.notEqual(liveId, assignmentId);
  assert.equal(b.reports[0].id, liveId);
  assert.equal(
    ((await ok(call("report", "a", liveId))) as Report).title,
    "A live",
  );
  assert.equal(
    ((await ok(call("report", "b", liveId))) as Report).title,
    "B live",
  );
  assert.equal((await call("report", "b", assignmentId)).status, 404);
  assert.equal((await call("report", "a", key)).status, 404);
  assert.deepEqual(a.warnings, ["Report 2 is damaged and cannot be shown."]);
  assert.deepEqual(b.warnings, ["Report bad is damaged and cannot be shown."]);
  assert.deepEqual(
    (await legacy.library(1)).reports.map((row) => (row as { id: string }).id),
    ["1"],
  );
  await ok(call("stop", "a", link));
  assert.equal((await call("task", undefined, link)).status, 404);
  assert.equal(
    ((await ok(call("report", "a", assignmentId))) as Report).title,
    "Assignment · A",
  );
});
