import test from "node:test";
import assert from "node:assert/strict";
import { checkQuality } from "../scripts/quality.ts";

function report(score: number, oversizedRate: number) {
  return {
    health_score: { score },
    vital_signs: { functions_over_60_loc_per_k: oversizedRate },
    summary: { functions_analyzed: 1500, max_unit_size_threshold: 60 },
  };
}

test("a score of exactly 90 passes with no oversized functions", () => {
  assert.doesNotThrow(() => checkQuality(report(90, 0)));
  assert.throws(() => checkQuality(report(89.9, 0)), /90/);
});

test("one oversized function fails even with a high score", () => {
  assert.throws(() => checkQuality(report(97, 0.7)), /60 lines/);
});

test("an incomplete or empty analysis cannot pass", () => {
  assert.throws(() => checkQuality({}), /incomplete/);
  const empty = report(100, 0);
  empty.summary.functions_analyzed = 0;
  assert.throws(() => checkQuality(empty), /incomplete/);
});

test("the advisory goal requires more than 95 without raising the minimum", () => {
  for (const score of [90, 95, 95.1]) {
    assert.deepEqual(checkQuality(report(score, 0)), {
      score,
      goalMet: score === 95.1,
    });
  }
});
