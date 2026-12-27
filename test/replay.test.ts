import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { capture, difference } from "./replay/compare.ts";

test("the local application matches the reviewed replay contract", () => {
  const expected = JSON.parse(
    readFileSync(new URL("replay/baseline-v1.json", import.meta.url), "utf8"),
  );
  assert.equal(difference(expected, capture(process.cwd())), undefined);
});
