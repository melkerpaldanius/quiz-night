import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApi } from "../src/api.ts";
import { localSessions } from "../src/submissions.ts";
import { Store, asyncQuizStorage } from "../src/store.ts";
import { starters } from "../src/starter.ts";

test("a competing save between delete check and delete cannot be lost", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "delete-race-"));
  const a = new Store(dir);
  const b = new Store(dir);
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE tasks(id TEXT PRIMARY KEY, body TEXT)");
  t.after(() => {
    a.close();
    b.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const quiz = { ...starters[0], id: "delete-race" };
  a.save(quiz);
  const oldStamp = a.stamp(quiz.id);
  const stamp = a.stamp.bind(a);
  a.stamp = (id) => {
    const value = stamp(id);
    assert.throws(
      () => b.save({ ...quiz, title: "Concurrent update" }),
      /locked/,
    );
    return value;
  };
  const sessions = localSessions(db, a, () => {});
  const api = createApi({
    hostSessions: sessions,
    guestSessions: sessions,
    store: asyncQuizStorage(a),
    hosts: new Set(),
    secret: "secret",
    identity: {
      profile: "local",
      allowsOrigin: () => true,
      identify: () => ({ profile: "local", role: "host" }),
    },
    port: () => 0,
    now: () => 0,
  });
  const response = await api("delete", {
    id: quiz.id,
    body: { stamp: oldStamp },
    token: "secret",
    laptop: true,
  });
  assert.equal(response.status, 200);
  assert.equal(b.get(quiz.id), undefined);
  b.save({ ...quiz, title: "Concurrent update" });
  a.stamp = stamp;
  const stale = await api("delete", {
    id: quiz.id,
    body: { stamp: oldStamp },
    token: "secret",
    laptop: true,
  });
  assert.equal(stale.status, 409);
  assert.equal(b.get(quiz.id)?.title, "Concurrent update");
});
