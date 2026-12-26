import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parsePaste, validate } from "../src/quiz.ts";
import { Store } from "../src/store.ts";
import { points } from "../src/scoring.ts";

const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

test("image deduplication, restart, export, reimport, deletion", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const q = {
    id: "first",
    title: "Paris",
    theme: "#5f35f2",
    music: false,
    questions: parsePaste("Capital of France?\n* Paris\nMilan"),
  };
  q.questions[0].image = image;
  q.questions[0].options[0].image = image;
  const store = new Store(dir);
  store.save(q);
  store.close();
  assert.equal(readdirSync(join(dir, "images")).length, 1);
  const reopened = new Store(dir);
  assert.deepEqual(reopened.get("first"), q);
  const copy = validate(JSON.parse(JSON.stringify(reopened.get("first"))));
  reopened.save({ ...copy, id: "second" });
  reopened.delete("first");
  assert.equal(reopened.get("first"), undefined);
  assert.deepEqual(reopened.get("second"), { ...q, id: "second" });
  const { title, theme } = q;
  assert.deepEqual(reopened.list(), [
    {
      id: "second",
      title,
      theme,
      questions: 1,
      stamp: reopened.stamp("second"),
    },
  ]);
  const before = reopened.stamp("second");
  reopened.save({ ...q, id: "second", title: "Rome" });
  assert.notEqual(reopened.stamp("second"), before);
  assert.equal(reopened.stamp("first"), undefined);
  reopened.close();
});

test("a number key from the first releases can still be answered", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  const question = {
    type: "number" as const,
    prompt: "How many?",
    options: [],
    correct: "16",
    seconds: 20,
  };
  store.save({
    id: "old",
    title: "Old",
    theme: "#5f35f2",
    music: false,
    questions: [question],
  });
  // Validation refuses such a key today, so write it as the old version did.
  const db = new DatabaseSync(join(dir, "quizzes.sqlite"));
  const [{ body }] = db.prepare("SELECT body FROM quizzes").all();
  db.prepare("UPDATE quizzes SET body=?").run(
    String(body).replace('"correct":"16"', '"correct":"0x10"'),
  );
  db.close();
  const [opened] = store.get("old")!.questions;
  assert.equal(opened.correct, "16");
  assert.equal(points(opened, "16", 1), 1000);
  store.close();
});
