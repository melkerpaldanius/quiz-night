import test from "node:test";
import assert from "node:assert/strict";
import { favorites, popularPoints, popularScore } from "../src/popular.ts";
import { awardsPoints, isLiveOnly, isScored, points } from "../src/scoring.ts";
import { kinds } from "../src/types.ts";
import { item } from "./question.ts";

const votes = (...choices: number[]) =>
  choices.map((choice) => ({ answer: [choice], points: 0 }));

test("the option with the most votes wins, whatever the order of the votes", () => {
  assert.deepEqual(favorites(votes(2, 0, 2, 1)), [2]);
  assert.deepEqual(favorites(votes(0, 1, 2, 2)), [2]);
  assert.deepEqual(favorites(votes(3)), [3]);
});

test("every option that shares the lead wins, and no votes give no winner", () => {
  assert.deepEqual(favorites(votes(3, 1, 3, 1, 0)), [1, 3]);
  assert.deepEqual(favorites(votes(3, 2, 1, 0)), [0, 1, 2, 3]);
  assert.deepEqual(favorites([]), []);
});

test("winners share the same points and everyone else gets none", () => {
  assert.equal(popularPoints, 1000);
  assert.equal(popularScore([1], [1]), 1000);
  assert.equal(popularScore([1, 3], [3]), 1000);
  assert.equal(popularScore([1, 3], [0]), 0);
  assert.equal(popularScore([], [0]), 0);
});

test("in rooms from 1 to 100 the winners hold the highest count and nobody else scores", () => {
  for (let size = 1; size <= 100; size++) {
    const results = votes(
      ...Array.from({ length: size }, (_, i) => (i * i + size) % 4),
    );
    const winners = favorites(results);
    const count = (choice: number) =>
      results.filter(({ answer }) => answer[0] === choice).length;
    const most = Math.max(...[0, 1, 2, 3].map(count));
    for (const choice of [0, 1, 2, 3])
      assert.equal(
        popularScore(winners, [choice]) > 0,
        count(choice) === most,
        `room of ${size}, option ${choice}`,
      );
  }
});

test("a popular vote awards points without an answer key and needs a live room", () => {
  const popular = item(3, "popular", []);
  assert.equal(isScored(popular), false);
  assert.equal(awardsPoints(popular), true);
  // Nothing can be graded before the vote closes.
  assert.equal(points(popular, [0], 1), 0);
  for (const type of kinds) {
    const q = item(2, type);
    if (type !== "popular") assert.equal(awardsPoints(q), isScored(q), type);
    assert.equal(
      isLiveOnly(q),
      ["popular", "anonymous", "open"].includes(type),
      type,
    );
  }
});
