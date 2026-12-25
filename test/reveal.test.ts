import { test } from "node:test";
import assert from "node:assert/strict";
import * as scoring from "../src/scoring.ts";

test("speed comparisons use only correct answers with a known time, including ties", () => {
  const correct = { answer: [0], points: 800, elapsedMs: 1240 };
  const wrong = { answer: [1], points: 0, elapsedMs: 25 };
  assert.equal(scoring.fastestMs([correct, wrong, { ...correct }]), 1240);
  assert.equal(scoring.fastestMs([wrong]), undefined);
  assert.equal(scoring.fastestMs([]), undefined);
  assert.equal(
    scoring.fastestMs([correct, { answer: [0], points: 700 }]),
    undefined,
  );
  assert.equal(scoring.fastestMs([{ ...correct, elapsedMs: 0 }]), 0);
});

test("distinct millisecond times stay distinct even when only one earns the speed award", () => {
  assert.equal(scoring.formatTime(1200), "1.20 s");
  assert.equal(scoring.formatTime(1240), "1.24 s");
  assert.equal(scoring.formatTime(1241), "1.241 s");
  assert.equal(scoring.formatTime(1), "0.001 s");
  assert.equal(scoring.formatTime(0), "0.00 s");
});
