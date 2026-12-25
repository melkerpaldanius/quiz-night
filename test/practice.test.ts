import test from "node:test";
import assert from "node:assert/strict";
import { practiceFeedback, practiceScore } from "../src/practice.ts";
import { item } from "./question.ts";

const q = item(2);
const poll = item(2, "poll", []);
const right = [0];
const wrong = [1];

test("consecutive correct answers build a streak that a mistake ends", () => {
  const questions = [q, q, q, q];
  const answers = [right, right, wrong, right];
  assert.deepEqual(
    questions.map((_, i) => practiceFeedback(questions, answers, i)),
    [
      { earned: 1000, streak: 1 },
      { earned: 1000, streak: 2 },
      { earned: 0, streak: 0 },
      { earned: 1000, streak: 1 },
    ],
  );
});

test("open questions earn nothing and keep the streak", () => {
  const questions = [q, poll, q];
  const answers = [right, wrong, right];
  assert.deepEqual(practiceFeedback(questions, answers, 1), { streak: 0 });
  assert.deepEqual(practiceFeedback(questions, answers, 2), {
    earned: 1000,
    streak: 2,
  });
});

test("a question without an answer has no feedback yet", () => {
  assert.deepEqual(practiceFeedback([q, q], [right], 1), { streak: 0 });
  assert.deepEqual(practiceFeedback([q], [], 0), { streak: 0 });
});

test("the final score adds full points for each correct answer", () => {
  const questions = [q, poll, item(3, "multi", [0, 2]), q];
  assert.equal(practiceScore(questions, [right, right, [2, 0], wrong]), 2000);
  assert.equal(practiceScore(questions, []), 0);
});

test("a popular vote earns nothing alone and keeps the streak", () => {
  const popular = item(2, "popular", []);
  const questions = [q, popular, q];
  const answers = [right, right, right];
  assert.deepEqual(practiceFeedback(questions, answers, 1), { streak: 0 });
  assert.equal(practiceFeedback(questions, answers, 2).streak, 2);
  assert.equal(practiceScore(questions, answers), 2000);
});
