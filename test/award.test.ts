import test from "node:test";
import assert from "node:assert/strict";
import { award, typedAnswers, withApproved } from "../src/award.ts";
import type { Question, Result } from "../src/types.ts";

const text: Question = {
  type: "text",
  prompt: "Who wrote the ninth symphony?",
  options: [],
  correct: "Beethoven",
  seconds: 20,
};

test("a first round gives everyone a place, and nobody has moved", () => {
  const before = ["Ari", "Bo", "Cy"].map((name) => ({ name, score: 0 }));
  assert.deepEqual(award(before, [0, 900, 700], true), {
    previousOrder: undefined,
    after: [
      { score: 0, streak: 0, place: 3 },
      { score: 900, streak: 1, place: 1 },
      { score: 700, streak: 1, place: 2 },
    ],
  });
});

test("a later round counts from the standings before it", () => {
  const before = [
    { name: "Ari", score: 1000, streak: 2, place: 1 },
    { name: "Bo", score: 500, streak: 0, place: 3 },
    { name: "Cy", score: 800, streak: 1, place: 2 },
    // Joined after the round before, so there is no place to move from.
    { name: "Di", score: 0 },
  ];
  const copy = structuredClone(before);
  assert.deepEqual(award(before, [0, 1000, 700, 600], true), {
    previousOrder: ["Ari", "Cy", "Bo"],
    after: [
      { score: 1000, streak: 0, place: 3, movement: -2 },
      { score: 1500, streak: 1, place: 1, movement: 2 },
      { score: 1500, streak: 2, place: 1, movement: 1 },
      { score: 600, streak: 1, place: 4 },
    ],
  });
  // Counting must leave the standings alone, or a second count goes wrong.
  assert.deepEqual(before, copy);
});

test("a round without right or wrong leaves every streak as it was", () => {
  const before = [
    { name: "Ari", score: 0, streak: 2, place: 1 },
    { name: "Bo", score: 0 },
  ];
  const { after } = award(before, [1000, 0], false);
  assert.deepEqual(after, [
    { score: 1000, streak: 2, place: 1, movement: 0 },
    { score: 0, place: 2 },
  ]);
});

test("equal scores share a place in rooms of every size", () => {
  for (const size of [1, 2, 8, 9, 20, 21, 100]) {
    const before = Array.from({ length: size }, (_, i) => ({
      name: "P" + i,
      score: 0,
    }));
    const points = before.map((_, i) => 100 * Math.floor(i / 2));
    const { after } = award(before, points, true);
    after.forEach(({ place, score }) =>
      assert.equal(place, 1 + points.filter((p) => p > score).length),
    );
  }
  assert.deepEqual(award([], [], true).after, []);
});

test("approved answers count beside those that the quiz accepts", () => {
  const known = { ...text, accept: ["Ludwig"] };
  const copy = structuredClone(known);
  assert.deepEqual(withApproved(known, ["bethoven"]).accept, [
    "Ludwig",
    "bethoven",
  ]);
  assert.deepEqual(known, copy, "the quiz itself never changes");
  assert.deepEqual(withApproved(text, ["bethoven"]).accept, ["bethoven"]);
  // Nothing may be left behind when the last approval is taken back.
  assert.deepEqual(withApproved(text, []), text);
  assert.deepEqual(withApproved(known, []), known);
});

test("typed answers are gathered by how they read, with what a host can do", () => {
  const typed = (answer: string, points = 0): Result => ({ answer, points });
  const results = [
    typed("Beethoven", 900),
    typed("Bethoven"),
    typed(" bethoven ", 0),
    typed("Mozart"),
    typed("beethoven", 700),
    typed("Beethoven", 600),
    typed("Betoven", 650),
  ];
  assert.deepEqual(typedAnswers(results, ["betoven"]), [
    { word: "beethoven", count: 3, verdict: "right" },
    { word: "bethoven", count: 2, verdict: "wrong" },
    { word: "mozart", count: 1, verdict: "wrong" },
    { word: "betoven", count: 1, verdict: "approved" },
  ]);
  assert.deepEqual(typedAnswers([], undefined), []);
});
