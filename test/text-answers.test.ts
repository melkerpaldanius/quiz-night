import test from "node:test";
import assert from "node:assert/strict";
import { points } from "../src/scoring.ts";
import { item } from "./question.ts";

// Tests marked `todo` are bugs that test/ephyra found. They run and are
// reported without failing the suite. To fix one, remove `todo` first.

test("a different typed answer earns nothing", () => {
  const q = item(0, "text", "Stockholm");
  for (const wrong of ["Oslo", "Stockhol", "Stockholmm", "Stock holm", "S"])
    assert.equal(points(q, wrong, 1), 0, wrong);
  assert.equal(points(q, " STOCKHOLM ", 1), 1000);
});

test("a text key that looks like a number is compared as text", () => {
  const q = item(0, "text", "0x10");
  assert.equal(points(q, "0X10", 1), 1000);
  assert.equal(points(q, "16", 1), 0);
});

test("a typed answer counts in either Unicode spelling", { todo: true }, () => {
  const composed = "Malmö".normalize("NFC");
  const decomposed = "Malmö".normalize("NFD");
  assert.equal(points(item(0, "text", decomposed), composed, 1), 1000);
  assert.equal(points(item(0, "text", composed), decomposed, 1), 1000);
});

test(
  "a typed answer counts with an iPhone's apostrophe",
  { todo: true },
  () => {
    const q = item(0, "text", "McDonald's");
    assert.equal(points(q, "McDonald’s", 1), 1000);
  },
);
