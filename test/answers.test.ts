import { test } from "node:test";
import assert from "node:assert/strict";
import { answerText } from "../src/answers.ts";
import type { Question } from "../src/types.ts";

const east = "East side of the long trail through the forest";
const west = "West side of the long trail through the forest";
const q: Question = {
  prompt: "Choose",
  type: "order",
  options: [{ text: east }, { text: west }, { text: "" }],
  correct: [1, 0],
  seconds: 15,
};
test("long ordered and multiple choices stay identifiable in receipts and reports", () => {
  assert.equal(answerText(q, [0, 1]), east + " → " + west);
  assert.equal(
    answerText({ ...q, type: "multi" }, [1, 0]),
    west + " + " + east,
  );
  assert.equal(answerText(q, [2]), "Picture C");
  const six = { ...q, options: Array(6).fill({ text: "" }) };
  assert.equal(answerText(six, [4, 5]), "Picture E → Picture F");
  assert.equal(answerText({ ...q, type: "rating" }, [3]), "3");
  assert.equal(answerText({ ...q, type: "text" }, "Paris"), "Paris");
});
