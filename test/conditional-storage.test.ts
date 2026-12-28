import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../src/store.ts";
import { starters } from "../src/starter.ts";
import { validate } from "../src/quiz.ts";

const version = (value: object) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

test("the saved version and retry use the persisted, validated quiz", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-conditional-"));
  const store = new Store(dir);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const draft = { ...starters[0], id: "conditional", title: "  A quiz  " };
  const saved = store.saveIfVersion(draft, undefined);
  const persisted = store.get(draft.id);
  assert.ok(persisted);
  assert.equal(persisted.title, "A quiz");
  assert.deepEqual(saved, {
    version: version(persisted),
    stamp: store.stamp(draft.id),
  });
  assert.deepEqual(store.saveIfVersion(draft, undefined), saved);
});

test("an automatic SQLite rollback preserves the write error and allows retry", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-conditional-"));
  const store = new Store(dir);
  const db = new DatabaseSync(join(dir, "quizzes.sqlite"));
  t.after(() => {
    db.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const original = validate({ ...starters[0], id: "conditional" });
  assert.ok(store.saveIfVersion(original, undefined));
  db.exec(`
    CREATE TRIGGER reject_quiz AFTER INSERT ON quizzes
    BEGIN SELECT RAISE(ROLLBACK, 'review write rejected'); END
  `);
  const next = { ...original, title: "Retried" };
  assert.throws(
    () => store.saveIfVersion(next, version(original)),
    /review write rejected/,
  );
  assert.deepEqual(store.get(original.id), original);
  db.exec("DROP TRIGGER reject_quiz");
  assert.ok(store.saveIfVersion(next, version(original)));
});

test("a held SQLite writer lock leaves state intact and allows retry", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-conditional-"));
  const store = new Store(dir);
  const db = new DatabaseSync(join(dir, "quizzes.sqlite"));
  t.after(() => {
    db.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const quiz = validate({ ...starters[0], id: "conditional" });
  db.exec("BEGIN IMMEDIATE");
  const started = performance.now();
  assert.throws(
    () => store.saveIfVersion(quiz, undefined),
    /database is locked/,
  );
  assert.ok(performance.now() - started >= 100, "waits for the writer lock");
  assert.equal(store.get(quiz.id), undefined);
  db.exec("ROLLBACK");
  assert.ok(store.saveIfVersion(quiz, undefined));
});

test("conditional writes reject stale edits and retry across reopening", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-conditional-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = new Store(dir);
  const b = new Store(dir);
  const original = validate({ ...starters[0], id: "conditional" });
  const first = { ...original, title: "First" };
  const second = { ...original, title: "Second" };
  assert.ok(a.saveIfVersion(original, undefined));
  assert.ok(a.saveIfVersion(first, version(original)));
  assert.equal(b.saveIfVersion(second, version(original)), undefined);
  assert.deepEqual(b.get(original.id), first);
  a.close();
  b.close();
  const reopened = new Store(dir);
  assert.ok(reopened.saveIfVersion(first, version(original)));
  assert.equal(reopened.saveIfVersion(second, version(original)), undefined);
  assert.deepEqual(reopened.get(original.id), first);
  reopened.close();
});

test("a rejected write leaves the old quiz readable and allows retry", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-conditional-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  const original = validate({ ...starters[0], id: "conditional" });
  assert.ok(store.saveIfVersion(original, undefined));
  const bad = { ...original, title: "" };
  assert.throws(() => store.saveIfVersion(bad, version(original)));
  assert.deepEqual(store.get(original.id), original);
  const next = { ...original, title: "Retried" };
  assert.ok(store.saveIfVersion(next, version(original)));
  store.close();
});

test("media write failure rolls back the quiz and can be retried", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-conditional-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  const original = validate({ ...starters[0], id: "conditional" });
  assert.ok(store.saveIfVersion(original, undefined));
  const next = {
    ...original,
    image:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  };
  rmSync(join(dir, "images"), { recursive: true });
  writeFileSync(join(dir, "images"), "blocked");
  assert.throws(() => store.saveIfVersion(next, version(original)));
  assert.deepEqual(store.get(original.id), original);
  rmSync(join(dir, "images"));
  mkdirSync(join(dir, "images"));
  assert.ok(store.saveIfVersion(next, version(original)));
  store.close();
  const reopened = new Store(dir);
  assert.deepEqual(reopened.get(original.id), next);
  reopened.close();
});
