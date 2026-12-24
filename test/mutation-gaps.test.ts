import test from "node:test";
import assert from "node:assert/strict";
import { blank, parsePaste, validate } from "../src/quiz.ts";
import { fastestMs, points, valid } from "../src/scoring.ts";
import { firstDraftIssue } from "../src/draft.ts";
import type { Quiz } from "../src/types.ts";

function quiz(): Quiz {
  return {
    id: "local",
    title: "Test round",
    theme: "#005050",
    music: false,
    questions: parsePaste("Pick two\n* A\nB\n* C\nD\n\nPick one\nA\n* B"),
  };
}

test("multiple select checks every choice even when the answer length matches", () => {
  const [q] = quiz().questions;
  assert.equal(points(q, [2, 0], 1), 1000);
  for (const choices of [
    [0, 1],
    [1, 2],
    [0, 0],
    [1, 3],
    [0, 2, 3],
  ])
    assert.equal(points(q, choices, 1), 0);
});

test("a rating is exactly one whole star value from one through five", () => {
  const q = blank("rating");
  for (const n of [1, 2, 3, 4, 5]) assert.ok(valid(q, [n]));
  for (const choice of [[], [0], [6], [1, 2], [2.5], ["3"], 3])
    assert.equal(valid(q, choice), false, JSON.stringify(choice));
});

test("the fastest correct time can be in the middle of the response list", () => {
  const responses = [
    { answer: [0], points: 600, elapsedMs: 1800 },
    { answer: [0], points: 950, elapsedMs: 125 },
    { answer: [1], points: 0, elapsedMs: 5 },
    { answer: [0], points: 800, elapsedMs: 550 },
  ];
  assert.equal(fastestMs(responses), 125);
  assert.equal(fastestMs(responses.reverse()), 125);
});

test("exact numeric scoring distinguishes signs and decimal positions", () => {
  const q = { ...blank("number"), correct: "-0.25" };
  for (const value of ["-.25", " -25e-2 ", "-2.50E-1"])
    assert.equal(points(q, value, 1), 1000, value);
  for (const value of ["+0.25", "0.25", "-25", "-2.5", "-0.025"])
    assert.equal(points(q, value, 1), 0, value);
  for (const bad of ["a25", "1a5", "2.3.4", "e1", "+", "3e+", "1-2", "25e1x"])
    assert.equal(valid(q, bad), false, bad);
});

test("paste strips whitespace and stars without losing answer text or choice order", () => {
  const [q] = parsePaste("  First?  \r\n  red  \r\n  *blue  \r\n green ");
  assert.equal(q.prompt, "First?");
  assert.deepEqual(q.options, [
    { text: "red" },
    { text: "blue" },
    { text: "green" },
  ]);
  assert.equal(q.type, "single");
  assert.deepEqual(q.correct, [1]);
  assert.throws(() => parsePaste("Missing text?\n*  \nblue"));
  assert.throws(() => parsePaste("No key?\nred *\nblue"));
});

test("manual choice questions need content in every answer and a valid key", () => {
  const source = quiz();
  const [, q] = source.questions;
  q.options[1].text = "   ";
  assert.throws(() => validate(source));
  q.options[1].text = "B";
  q.correct = [];
  assert.throws(() => validate(source));
  q.correct = [0, 1];
  assert.throws(() => validate(source));
  q.correct = [1];
  q.type = "poll";
  assert.throws(() => validate(source));
  q.correct = [];
  assert.doesNotThrow(() => validate(source));
});

test("a photo can replace option text, but a picture choice always needs its own photo", () => {
  const source = quiz();
  const [, q] = source.questions;
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  q.options[0] = { text: "", image };
  assert.doesNotThrow(() => validate(source));
  q.type = "picture";
  assert.throws(() => validate(source));
  q.options[1].image = image;
  assert.doesNotThrow(() => validate(source));
  assert.equal(firstDraftIssue(source), undefined);
});

test("an editor error identifies the question and choice with one-based numbers", () => {
  const source = quiz();
  source.questions[1].options[0].text = "";
  const issue = firstDraftIssue(source);
  assert.equal(issue?.index, 1);
  assert.equal(issue?.field, "option-0");
  assert.match(issue?.message ?? "", /Question 2\b.*answer 1\b/i);
});

test("pasted questions accept both maximum field lengths and reject overflow", () => {
  const question = "Q".repeat(300);
  const option = "X".repeat(120);
  assert.doesNotThrow(() => parsePaste(question + "\n* " + option + "\nY"));
  assert.throws(() => parsePaste(question + "Q\n* X\nY"));
  assert.throws(() => parsePaste("Q\n* " + option + "X\nY"));
});
