import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validate } from "../src/quiz.ts";
import { launch } from "../src/server.ts";
import { Store } from "../src/store.ts";
import type { Quiz } from "../src/types.ts";
import { item } from "./question.ts";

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

// Valid base64 whose unused last bits are not zero. Editors never write it, but
// an import can hold it.
const unusual = "data:image/gif;base64,R0lGODlhAAAAAB==";

test("an unusually encoded photo is stored as its usual encoding", (t) => {
  const { store, quiz } = setup(t, unusual);
  const checked = validate(quiz);
  const bytes = (image = "") => Buffer.from(image.split(",")[1], "base64");
  const { image } = checked.questions[0];
  assert.equal(image, "data:image/gif;base64,R0lGODlhAAAAAA==");
  assert.deepEqual(bytes(image), bytes(unusual));
  store.save(checked);
  assert.deepEqual(store.get("photo"), checked);
});

test("a quiz with an unusually encoded photo can be saved twice", async (t) => {
  const { quiz } = setup(t, unusual);
  const dir = mkdtempSync(join(tmpdir(), "quiz-photos-"));
  const app = await launch(dir, 0);
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function save(body: object) {
    const response = await fetch(app.url + "/api/save", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + app.secret,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  const creation = { quiz: { ...quiz, id: "" }, creationId: "a".repeat(32) };
  const first = await save(creation);
  assert.equal(first.status, 200, first.body.error);
  // The reply was lost, so the same creation arrives again.
  const retried = await save(creation);
  assert.equal(retried.status, 200, retried.body.error);
  const { id, version } = first.body;
  const again = await save({ quiz: { ...quiz, id }, version });
  assert.equal(again.status, 200, again.body.error);
});
