import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { OwnerScopedStore, Store } from "../src/store.ts";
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

test("ownerless stores do not create an owner table", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-schema-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const local = new Store(dir);
  t.after(() => local.close());
  const schema = new DatabaseSync(join(dir, "quizzes.sqlite"));
  assert.equal(schema.prepare("SELECT name FROM sqlite_master WHERE name='owned_quizzes'").get(), undefined);
  schema.close();
  assert.throws(() => new OwnerScopedStore(dir, ""), /Owner namespace is required/);
});

test("owner namespaces isolate reads and deletes from old local data", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-owners-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const legacy = validate({ ...starters[0], id: "shared-id", title: "Local" });
  const db = new DatabaseSync(join(dir, "quizzes.sqlite"));
  db.exec("CREATE TABLE quizzes (id TEXT PRIMARY KEY, body TEXT NOT NULL)");
  db.prepare("INSERT INTO quizzes VALUES (?,?)").run(legacy.id, JSON.stringify(legacy));
  db.close();
  const local = new Store(dir);
  const a = new OwnerScopedStore(dir, "opaque-owner-a");
  const b = new OwnerScopedStore(dir, "opaque-owner-b");
  t.after(() => { local.close(); a.close(); b.close(); });
  assert.deepEqual(local.get(legacy.id), legacy);
  assert.equal(a.get(legacy.id), undefined);
  assert.deepEqual(a.legacyList([]), []);
  const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const first = validate({ ...legacy, title: "A", image });
  const second = validate({ ...legacy, title: "B" });
  a.save(first);
  b.save(second);
  assert.deepEqual(a.get(legacy.id), first);
  assert.deepEqual(b.get(legacy.id), second);
  assert.deepEqual(local.get(legacy.id), legacy);
  assert.deepEqual(a.legacyList([]), [first]);
  assert.deepEqual(b.legacyList([]), [second]);
  assert.deepEqual(local.legacyList([]), [legacy]);
  assert.equal(a.list()[0]?.title, "A");
  assert.equal(b.list()[0]?.title, "B");
  assert.equal(local.list()[0]?.title, "Local");
  assert.equal(a.cover(legacy.id), image);
  assert.equal(b.cover(legacy.id), undefined);
  assert.notEqual(a.stamp(legacy.id), b.stamp(legacy.id));
  const bStamp = b.stamp(legacy.id);
  a.delete(legacy.id);
  assert.equal(a.stamp(legacy.id), undefined);
  assert.equal(a.cover(legacy.id), undefined);
  assert.equal(b.stamp(legacy.id), bStamp);
  assert.deepEqual(b.get(legacy.id), second);
  assert.deepEqual(local.get(legacy.id), legacy);
  const reopened = new Store(dir);
  assert.deepEqual(reopened.get(legacy.id), legacy);
  reopened.close();
});

test("owner conditional writes compare and delete only their own version", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-owners-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const a = new OwnerScopedStore(dir, "opaque-owner-a");
  const b = new OwnerScopedStore(dir, "opaque-owner-b");
  t.after(() => { a.close(); b.close(); });
  const first = validate({ ...starters[0], id: "shared-id", title: "A" });
  const second = validate({ ...starters[0], id: "shared-id", title: "B" });
  const av = a.saveIfVersion(first, undefined);
  const bv = b.saveIfVersion(second, undefined);
  assert.ok(av);
  assert.ok(bv);
  assert.deepEqual(a.saveIfVersion(first, "stale-version"), av);
  const changed = { ...first, title: "A updated" };
  assert.ok(a.saveIfVersion(changed, av.version));
  assert.equal(b.saveIfVersion({ ...second, title: "stale" }, av.version), undefined);
  assert.equal(a.deleteIfVersion(first.id, av.stamp, av.version), false);
  assert.equal(b.deleteIfVersion(second.id, bv.stamp, bv.version), true);
  assert.equal(b.get(second.id), undefined);
  assert.deepEqual(a.get(first.id), changed);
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
