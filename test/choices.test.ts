import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addChoice,
  inRightOrder,
  isComplete,
  markChoice,
  placeChoice,
  removeChoice,
  tapChoice,
  votesFor,
} from "../src/choices.ts";
import { blank } from "../src/quiz.ts";
import type { Answer, Kind, Question } from "../src/types.ts";

const names = ["Rome", "Paris", "Oslo", "Tokyo", "Lima", "Cairo"];
const asked = (type: Kind, count: number, correct: number[]): Question => ({
  ...blank(type),
  prompt: "Which one?",
  options: names.slice(0, count).map((text) => ({ text })),
  correct,
});
// The marked answers by name, so that a test does not depend on their places.
const marked = ({ options, correct }: Pick<Question, "options" | "correct">) =>
  (correct as number[]).map((i) => options[i].text);

test("removing an answer keeps the mark on the same answers, wherever they stood", () => {
  for (let count = 3; count <= 6; count++)
    for (let gone = 0; gone < count; gone++)
      for (let right = 0; right < count; right++) {
        const q = asked("single", count, [right]);
        const after = removeChoice(q, gone);
        const where = `${gone} of ${count}, right ${right}`;
        assert.deepEqual(
          after.options.map(({ text }) => text),
          names.slice(0, count).filter((_, i) => i !== gone),
          where,
        );
        // The host has to choose again when the right answer goes.
        assert.deepEqual(
          marked(after),
          gone === right ? [] : [names[right]],
          where,
        );
      }
});

test("removing an answer keeps every other mark and the right order of the rest", () => {
  const several = asked("multi", 5, [0, 2, 4]);
  assert.deepEqual(marked(removeChoice(several, 2)), ["Rome", "Lima"]);
  assert.deepEqual(marked(removeChoice(several, 1)), ["Rome", "Oslo", "Lima"]);
  const order = asked("order", 4, [2, 0, 3, 1]);
  assert.deepEqual(marked(removeChoice(order, 0)), ["Oslo", "Tokyo", "Paris"]);
  assert.deepEqual(
    order.correct,
    [2, 0, 3, 1],
    "the draft before is untouched",
  );
});

test("a new answer is empty, unmarked and comes last in an order", () => {
  const single = addChoice(asked("single", 2, [1]));
  assert.deepEqual(single.options.at(-1), { text: "" });
  assert.deepEqual(single.correct, [1]);
  assert.deepEqual(addChoice(asked("poll", 5, [])).correct, []);
  const order = addChoice(asked("order", 3, [2, 0, 1]));
  assert.deepEqual(order.correct, [2, 0, 1, 3]);
  assert.equal(order.options.length, 4);
});

test("marking moves the only right answer, and turns one of several on and off", () => {
  for (const type of ["single", "picture", "boolean"] as const) {
    const q = asked(type, 2, [0]);
    assert.deepEqual(markChoice(q, 1), { correct: [1] });
    assert.deepEqual(markChoice(q, 0), { correct: [0] });
  }
  const several = asked("multi", 4, [1, 3]);
  assert.deepEqual(markChoice(several, 0), { correct: [0, 1, 3] });
  assert.deepEqual(markChoice(several, 1), { correct: [3] });
});

test("a new place in an order trades places with the answer that had it", () => {
  const q = asked("order", 4, [2, 0, 3, 1]);
  for (let choice = 0; choice < 4; choice++)
    for (let place = 0; place < 4; place++) {
      const before = q.correct as number[];
      const { correct } = placeChoice(q, choice, place);
      assert.equal(correct[place], choice);
      assert.equal(correct[before.indexOf(choice)], before[place]);
      assert.deepEqual([...correct].sort(), [0, 1, 2, 3]);
    }
});

test("a player taps answers on and off, in the order of the taps", () => {
  let chosen: number[] = [];
  for (const tap of [3, 0, 2]) chosen = tapChoice(chosen, tap);
  assert.deepEqual(chosen, [3, 0, 2]);
  assert.deepEqual(tapChoice(chosen, 0), [3, 2]);
  assert.deepEqual(tapChoice(tapChoice(chosen, 3), 3), [0, 2, 3]);
});

test("an order needs every answer, and a choice of several needs one", () => {
  for (const type of ["order", "favorites"] as const) {
    const q = asked(type, 3, type === "order" ? [0, 1, 2] : []);
    assert.equal(isComplete(q, [2, 0]), false);
    assert.equal(isComplete(q, [2, 0, 1]), true);
  }
  assert.equal(isComplete(asked("multi", 3, [0]), []), false);
  assert.equal(isComplete(asked("multi", 3, [0]), [2]), true);
});

test("an answer counts the people who picked it, and never typed words", () => {
  const votes = (...answers: Answer[]) => answers.map((answer) => ({ answer }));
  const picked = votes([0], [0, 2], [2], [1, 2]);
  assert.deepEqual(
    [0, 1, 2, 3].map((i) => votesFor(picked, i)),
    [2, 1, 3, 0],
  );
  assert.equal(votesFor(votes("0", ["0", "1"]), 0), 0);
  assert.equal(votesFor([], 0), 0);
});

test("the reveal lists an order from first to last, and other answers as asked", () => {
  const rows = [0, 1, 2].map((index) => ({ index, text: names[index] }));
  const listed = (q: Question) => inRightOrder(q, rows).map(({ text }) => text);
  assert.deepEqual(listed(asked("order", 3, [2, 0, 1])), [
    "Oslo",
    "Rome",
    "Paris",
  ]);
  assert.deepEqual(listed(asked("multi", 3, [2, 0])), names.slice(0, 3));
  // A phone may get the question before the answer is out.
  assert.deepEqual(listed(asked("order", 3, [])), names.slice(0, 3));
  assert.deepEqual(rows[0].index, 0, "the rows of the question are untouched");
});
