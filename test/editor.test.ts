import { kinds } from "../src/types.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePaste, validate, blank } from "../src/quiz.ts";
import { Store } from "../src/store.ts";

const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const pasted = `Capital of France?
* Paris
Milan
Lisbon

Which are even?
* 2
3
* 4
5`;

test("paste detects the number of correct answers and rejects incomplete questions", () => {
  const questions = parsePaste(pasted);
  assert.equal(questions.length, 2);
  assert.throws(() => parsePaste("Only a question"));
  assert.throws(() => parsePaste("Prompt?\n* yes\n" + "n".repeat(121)));
  assert.throws(() => parsePaste("x".repeat(301) + "\n* yes\nno"));

  assert.throws(() => parsePaste("Too many?\n* A\nB\nC\nD\nE"));
});

test("validate scoring keys, count and images", () => {
  const base = {
    id: "first",
    title: "Paris",
    theme: "#5f35f2",
    music: true,
    questions: parsePaste(pasted),
  };
  const [q, multi] = base.questions;
  assert.deepEqual(q.correct, [0]);
  assert.deepEqual(multi.correct, [0, 2]);
  assert.equal(multi.type, "multi");
  assert.deepEqual(validate(base), base);
  for (const change of [
    { correct: [1, 2] },
    { correct: [3] },
    { image: "file:///x" },
    { image: "data:image/png;base64,abc123" },
    { image: "data:image/png;base64,AAAA" },
    { image: "https://x.y" },
    { seconds: -5 },
    { type: "x" },
    { options: [{ text: "a" }] },
    { prompt: " " },
  ])
    assert.throws(() =>
      validate({ ...base, questions: [{ ...q, ...change }] }),
    );
});

test("image deduplication, restart, export, reimport, deletion", () => {
  const dir = mkdtempSync(join(tmpdir(), "qn-"));
  const q = {
    id: "first",
    title: "Paris",
    theme: "#5f35f2",
    music: false,
    questions: parsePaste(pasted),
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
  assert.deepEqual(reopened.list(), [{ ...q, id: "second" }]);
  reopened.close();
});
test("all eleven question types round-trip with appropriate answer keys", () => {
  const questions = kinds.map((type) => {
    const q = blank(type);
    q.prompt = type;
    if (type === "text") q.correct = "text";
    if (type === "number") q.correct = "12";
    if (type === "picture") q.options.forEach((o) => (o.image = image));
    else if (type !== "boolean")
      q.options.forEach((o, i) => (o.text = String(i)));
    return q;
  });
  const quiz = {
    id: "z",
    title: "Every type",
    music: false,
    theme: "#141748",
    questions,
  };
  assert.equal(questions.length, 11);
  assert.deepEqual(validate(JSON.parse(JSON.stringify(quiz))), quiz);
});

test("number keys and answers share exact decimal validation", () => {
  const quiz = { id: "quiz", title: "Numbers", theme: "#5937dc", music: true };
  const check = (correct: string) =>
    validate({
      ...quiz,
      questions: [{ ...blank("number"), prompt: "How many?", correct }],
    });
  for (const key of ["0x11", "NaN", "--2", "0b10"])
    assert.throws(() => check(key));
  for (const key of ["+1.100", "-7.2e-4", "9007199254740993", "1e600"])
    assert.equal(check(key).questions[0].correct, key);
});
test("old number keys import as decimal values without loosening normal validation", async () => {
  const quiz = {
    title: "Older export",
    id: "legacy",
    theme: "#123456",
    music: false,
    questions: ["0x11", "0b11", "0o11"].map((correct) => ({
      ...blank("number"),
      prompt: "How many?",
      correct,
    })),
  };
  assert.throws(() => validate(quiz));
  assert.deepEqual(
    validate(quiz, { fromFile: true }).questions.map((q) => q.correct),
    ["17", "3", "9"],
  );
  assert.equal(quiz.questions[0].correct, "0x11");
  assert.throws(() => validate({ questions: [{}] }, { fromFile: true }));
});
