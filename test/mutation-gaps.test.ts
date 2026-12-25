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

test("every selected choice must be a whole number that exists", () => {
  const q = { ...quiz().questions[0] };
  for (const bad of [
    [0, "2"],
    [0, 1.5],
    [0, 4],
    [-1, 0],
    [0, null],
  ])
    assert.equal(valid(q, bad), false, JSON.stringify(bad));
  assert.equal(valid({ ...blank("text"), correct: "7" }, 7), false);
});

test("true or false keeps both labels in order, and open questions no choices", () => {
  const source = quiz();
  const answers = (...texts: string[]) => texts.map((text) => ({ text }));
  source.questions = [{ ...blank("boolean"), prompt: "Really?" }];
  assert.doesNotThrow(() => validate(source));
  for (const options of [
    answers("False", "True"),
    answers("True", "No"),
    answers("Yes", "False"),
    answers("True", "False", "Maybe"),
  ]) {
    source.questions[0].options = options;
    assert.throws(() => validate(source), /True and False/);
  }
  const text = { ...blank("text"), prompt: "Name?", correct: "Al" };
  source.questions = [{ ...text, options: answers("A", "B") }];
  assert.throws(() => validate(source), /Unexpected choices/);
});

test("photos and themes are refused with anything before or after them", () => {
  const source = quiz();
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  for (const bad of ["x" + image, image + "\n<svg>", image + "="]) {
    source.questions[0].image = bad;
    assert.throws(() => validate(source), Error, bad);
  }
  source.questions[0].image = "data:image/jpeg;base64," + image.split(",")[1];
  assert.throws(() => validate(source), /Unsupported photo/);
  delete source.questions[0].image;
  for (const theme of ["x#005050", "#0050501", "#00505g"])
    assert.throws(() => validate({ ...source, theme }), Error, theme);
});

test("an import names the position of the first broken question", () => {
  const source = quiz();
  source.questions[1].seconds = 4;
  assert.throws(() => validate(source), /^Error: questions 2 seconds · /);
  source.questions[1].seconds = 20;
  source.questions[1].correct = [3];
  assert.throws(() => validate(source), /^Error: Question 2 · Check/);
});

test("a quiz can fill 8 MB and not more", () => {
  const source = quiz();
  // Four photos of at most 2 MB each, then text up to the exact limit.
  const photo = (length: number) =>
    "data:image/gif;base64,R0lGODlh" + "A".repeat(length);
  source.questions = Array.from({ length: 5 }, () => ({
    ...blank("rating"),
    prompt: "?",
    image: photo(1_599_000),
  }));
  const size = () => new TextEncoder().encode(JSON.stringify(source)).length;
  const room = 8_000_000 - size();
  source.questions[0].image = photo(1_599_000 + room - (room % 4));
  source.title += "x".repeat(8_000_000 - size());
  assert.equal(size(), 8_000_000);
  assert.doesNotThrow(() => validate(source));
  source.title += "x";
  assert.throws(() => validate(source), /too large/);
});
