import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApi } from "../src/api.ts";
import { Store, type QuizStorage } from "../src/store.ts";
import { starters } from "../src/starter.ts";

const identity = {
  profile: "local" as const,
  allowsOrigin: () => true,
  identify: () => ({ profile: "local" as const, role: "host" as const }),
};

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
        throw Object.assign(new Error("unavailable"), { code: "EIO" });
      }
      return local.saveIfVersion(quiz, expected);
    },
    delete: (id) => local.delete(id),
    deleteIfVersion: (id, stamp, version) => local.deleteIfVersion(id, stamp, version),
    list: (warnings) => local.list(warnings),
    legacyList: (warnings) => local.legacyList(warnings),
    cover: (id) => local.cover(id),
    stamp: (id) => local.stamp(id),
  };
  const api = createApi({
    db,
    store: adapter,
    save: () => {},
    hosts: new Set(),
    identity,
    secret: "secret",
    port: () => 0,
    now: () => 0,
  });
  const call = (body: Record<string, unknown>) => ({
    body,
    id: "",
    token: "secret",
    laptop: true,
  });
  const quiz = { ...starters[0], id: "boundary" };
  await assert.rejects(api("save", call({ quiz })), /unavailable/);
  assert.equal(local.get(quiz.id), undefined);
  const saved = await api("save", call({ quiz }));
  assert.equal(saved.status, 200);
  assert.equal((await api("save", call({ quiz }))).status, 200);
  assert.equal(
    (await api("save", call({ quiz: { ...quiz, title: "stale" } }))).status,
    409,
  );
  assert.deepEqual(local.get(quiz.id), quiz);
});
