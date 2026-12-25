import test from "node:test";
import assert from "node:assert/strict";
import { points } from "../src/scoring.ts";
import { item } from "./question.ts";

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
