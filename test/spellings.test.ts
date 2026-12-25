import test from "node:test";
import assert from "node:assert/strict";
import { withoutAnswer } from "../src/answers.ts";
import { changeQuestionType, firstDraftIssue } from "../src/draft.ts";
import { practiceScore } from "../src/practice.ts";
import { validate } from "../src/quiz.ts";
import { points } from "../src/scoring.ts";
import type { Question, Quiz } from "../src/types.ts";
import { item } from "./question.ts";

const text = (accept?: string[], correct = "Stockholm"): Question => ({
  type: "text",
  prompt: "The capital of Sweden?",
  options: [],
  correct,
  seconds: 20,
  ...(accept && { accept }),
});
const quiz = (...questions: Question[]): Quiz => ({
  id: "a",
  title: "Spellings",
  theme: "#005050",
  music: false,
  questions,
});
const saved = (q: Question) => validate(quiz(q)).questions[0];

test("every accepted spelling earns what the main answer earns", () => {
  const q = text(["Sthlm", "Tukholma", "Eken’s"]);
  for (const answer of ["Stockholm", "Sthlm", " STHLM ", "tukholma", "eken's"])
    for (const left of [0, 0.5, 1])
      assert.equal(points(q, answer, left), 500 + 500 * left, answer);
  for (const answer of ["Sthl", "Sthlm Tukholma", "Sthlm\nTukholma", "Ekens"])
    assert.equal(points(q, answer, 1), 0, answer);
  assert.equal(practiceScore([q, q], ["Sthlm", "Oslo"]), 1000);
});

test("accents count in an accepted spelling, in either Unicode form", () => {
  const q = text(["Åbo"], "Turku");
  assert.equal(points(q, "ÅBO".normalize("NFD"), 1), 1000);
  assert.equal(points(q, "Abo", 1), 0);
});

test("a question without other spellings accepts only its answer", () => {
  assert.equal(points(text(), "Stockholm", 1), 1000);
  assert.equal(points(text([]), "Sthlm", 1), 0);
});

test("saving drops blank lines, outer spaces and spellings that count as the same", () => {
  const list = ["", " Sthlm ", "sthlm", "STOCKHOLM", "  ", "Tukholma"];
  assert.deepEqual(saved(text(list)).accept, ["Sthlm", "Tukholma"]);
  assert.deepEqual(saved(text(["", "stockholm"])), text());
});

test("a quiz from before other spellings stays exactly the same", () => {
  const old = quiz(text(), item(2, "poll", []));
  old.questions[1].options.forEach((option) => delete option.image);
  delete old.questions[1].image;
  assert.equal(JSON.stringify(validate(old)), JSON.stringify(old));
});

test("ten other spellings are allowed, and the editor points to an eleventh", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => "Name " + i);
  assert.equal(saved(text(many(10))).accept?.length, 10);
  assert.equal(firstDraftIssue(quiz(text(many(10)))), undefined);
  // Blank lines and repeats are not spellings.
  assert.equal(
    firstDraftIssue(quiz(text([...many(10), "", "name 3"]))),
    undefined,
  );
  assert.throws(() => saved(text(many(11))), /up to 10 other spellings/);
  assert.equal(firstDraftIssue(quiz(text(many(11))))?.field, "accept");
  const long = quiz(text(["x".repeat(181)]));
  assert.throws(() => validate(long));
  assert.equal(firstDraftIssue(long)?.field, "accept");
});

test("other spellings belong to typed text and leave with the question type", () => {
  const q = text(["Sthlm"]);
  for (const type of ["number", "single", "poll", "cloud"] as const)
    assert.ok(!("accept" in changeQuestionType(q, type)), type);
  const stray = { ...item(2), image: undefined, accept: ["Option 1"] };
  stray.options = [{ text: "A" }, { text: "B" }];
  assert.ok(!("accept" in saved(stray)));
});

test("what a player gets before the reveal holds no spelling of the answer", () => {
  const hidden = withoutAnswer(text(["Sthlm"]));
  assert.doesNotMatch(JSON.stringify(hidden), /Stockholm|Sthlm|accept/);
  assert.deepEqual(hidden.correct, []);
  assert.equal(hidden.prompt, "The capital of Sweden?");
});
