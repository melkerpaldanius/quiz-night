import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePaste, validate } from "../src/quiz.ts";
import { Store } from "../src/store.ts";

const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

test("image deduplication, restart, export, reimport, deletion", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "qn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const q = {
    id: "first",
    title: "Paris",
    theme: "#5f35f2",
    music: false,
    questions: parsePaste("Capital of France?\n* Paris\nMilan"),
  };
  q.questions[0].image = image;
  q.questions[0].options[0].image = image;
  const store = new Store(dir);
  store.save(q);
  store.close();
  assert.equal(readdirSync(join(dir, "images")).length, 1);
  const reopened = new Store(dir);
  assert.deepEqual(reopened.get("first"), q);
  const copy = validate(JSON.parse(JSON.stringify(reopened.get("first"))));
  reopened.save({ ...copy, id: "second" });
  reopened.delete("first");
  assert.equal(reopened.get("first"), undefined);
  assert.deepEqual(reopened.list(), [{ ...q, id: "second" }]);
  reopened.close();
});
