import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn } from "node:timers/promises";
import { createApi } from "../src/api.ts";
import { localSessions } from "../src/submissions.ts";
import { Store, asyncQuizStorage, type QuizStorage } from "../src/store.ts";
import { starters } from "../src/starter.ts";

const identity = {
  profile: "local" as const,
  allowsOrigin: () => true,
  identify: () => ({ profile: "local" as const, role: "host" as const }),
};

function saveApi(
  db: DatabaseSync,
  store: Parameters<typeof createApi>[0]["store"],
) {
  const sessions = localSessions(
    db,
    { encode: JSON.stringify, decode: JSON.parse },
    () => {},
  );
  const api = createApi({
    hostSessions: sessions,
    guestSessions: sessions,
    store,
    hosts: new Set(),
    identity,
    secret: "secret",
    port: () => 0,
    now: () => 0,
  });
  return (body: Record<string, unknown>) =>
    api("save", { body, id: "", token: "secret", laptop: true });
}

test("an independent storage adapter can retry a failed save and reject a stale edit", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "storage-boundary-"));
  const local = new Store(dir);
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE tasks(id TEXT PRIMARY KEY, body TEXT)");
  t.after(() => {
    local.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let fail = true;
  const adapter: QuizStorage = {
    encode: (snapshot) => local.encode(snapshot),
    decode: (body) => local.decode(body),
    get: (id) => local.get(id),
    save: (quiz) => local.save(quiz),
    saveIfVersion: (quiz, expected) => {
      if (fail) {
        fail = false;
        throw Error("unavailable");
      }
      return local.saveIfVersion(quiz, expected);
    },
    delete: (id) => local.delete(id),
    deleteIfVersion: (id, stamp, version) =>
      local.deleteIfVersion(id, stamp, version),
    list: (warnings) => local.list(warnings),
    legacyList: (warnings) => local.legacyList(warnings),
    cover: (id) => local.cover(id),
    stamp: (id) => local.stamp(id),
  };
  const save = saveApi(db, asyncQuizStorage(adapter));
  const quiz = { ...starters[0], id: "boundary" };
  assert.equal((await save({ quiz: {} })).status, 400);
  await assert.rejects(save({ quiz }), /unavailable/);
  assert.equal(local.get(quiz.id), undefined);
  const saved = await save({ quiz });
  assert.equal(saved.status, 200);
  assert.equal((await save({ quiz })).status, 200);
  assert.equal((await save({ quiz: { ...quiz, title: "stale" } })).status, 409);
  assert.deepEqual(local.get(quiz.id), quiz);
});

test("delayed conditional operations preserve conflicts and lost-response retries", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "async-boundary-"));
  const local = new Store(dir);
  const db = new DatabaseSync(":memory:");
  t.after(() => {
    local.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.exec("CREATE TABLE tasks(id TEXT PRIMARY KEY, body TEXT)");
  const base = asyncQuizStorage(local);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  let loseReply = true;
  const store = {
    ...base,
    async saveIfVersion(
      quiz: Parameters<typeof base.saveIfVersion>[0],
      expected: unknown,
    ) {
      calls++;
      await gate;
      const result = await base.saveIfVersion(quiz, expected);
      if (result && loseReply) {
        loseReply = false;
        throw Error("lost reply");
      }
      return result;
    },
  };
  const save = saveApi(db, store);
  const quiz = { ...starters[0], id: "delayed" };
  const first = save({ quiz });
  const competing = save({ quiz: { ...quiz, title: "other" } });
  assert.equal(calls, 2);
  assert.equal(local.get(quiz.id), undefined);
  const settled = (request: typeof first) =>
    request.then(
      () => "response",
      () => "rejection",
    );
  const pending = Symbol("pending");
  assert.equal(
    await Promise.race([settled(first), settled(competing), nextTurn(pending)]),
    pending,
  );
  release();
  await assert.rejects(first, /lost reply/);
  assert.equal((await competing).status, 409);
  assert.equal((await save({ quiz })).status, 200);
  assert.equal(local.get(quiz.id)?.title, quiz.title);
});
