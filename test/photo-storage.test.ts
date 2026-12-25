import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import type { Quiz } from "../src/types.ts";
import { item } from "./question.ts";

// Tests marked `todo` are bugs that test/ephyra found. They run and are
// reported without failing the suite. To fix one, remove `todo` first.

function setup(t: test.TestContext, image: string) {
  const dir = mkdtempSync(join(tmpdir(), "quiz-photos-"));
  const store = new Store(dir);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const quiz: Quiz = {
    id: "photo",
    title: "Photo",
    theme: "#005050",
    music: false,
    questions: [{ ...item(0, "rating", []), image, options: [] }],
  };
  return { dir, store, quiz };
}

test("a photo is complete when a save is retried after a full disk", (t) => {
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const { dir, store, quiz } = setup(t, image);
  // The failed save left the first bytes of the photo under its final name.
  const name = createHash("sha256").update(image).digest("hex");
  const bytes = Buffer.from(image.split(",")[1], "base64");
  writeFileSync(join(dir, "images", name), bytes.subarray(0, 10));
  store.save(quiz);
  assert.equal(store.get("photo")?.questions[0].image, image);
  assert.deepEqual(readdirSync(join(dir, "images")), [name]);
});

test(
  // The server compares versions of the whole quiz, so any difference makes
  // the host's next save fail with "Quiz changed on another device".
  "an accepted photo is read back exactly as it was saved",
  { todo: true },
  (t) => {
    // Valid base64 whose unused last bits are not zero.
    const { store, quiz } = setup(t, "data:image/gif;base64,R0lGODlhAAAAAB==");
    store.save(quiz);
    const image = store.get("photo")?.questions[0].image;
    assert.equal(image, quiz.questions[0].image);
  },
);
