import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LivePhotos } from "../src/photos.ts";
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

test("a photo that was accepted is read back unchanged", (t) => {
  const { store, quiz } = setup(t, unusual);
  const checked = validate(quiz);
  store.save(checked);
  assert.deepEqual(store.get("photo"), checked);
});

test("a photo is complete after the system stopped the first save halfway", (t) => {
  const bytes = Buffer.alloc(300_000, 7);
  bytes.set([0xff, 0xd8, 0xff]);
  const image = "data:image/jpeg;base64," + bytes.toString("base64");
  const { dir, store, quiz } = setup(t, image);
  const file = join(dir, "quiz.json");
  writeFileSync(file, JSON.stringify(quiz));
  // The shell's file size limit cuts the write off after 100 kB, as a full
  // disk would. Depending on the system, the process fails or is killed.
  const script = `
    const { Store } = await import(${JSON.stringify(new URL("../src/store.ts", import.meta.url).href)});
    const { readFileSync } = await import("node:fs");
    new Store(process.argv[1]).save(JSON.parse(readFileSync(process.argv[2], "utf8")));`;
  const command = 'ulimit -f 100; "$@"';
  const args = ["--input-type=module", "-e", script, dir, file];
  const first = spawnSync("bash", [
    "-c",
    command,
    "limited",
    process.execPath,
    ...args,
  ]);
  assert.notEqual(first.status, 0, "the first save has to fail");
  assert.equal(store.get("photo"), undefined);
  store.save(quiz);
  assert.equal(store.get("photo")?.questions[0].image, image);
  assert.equal(readdirSync(join(dir, "images")).length, 1);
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

test("the photo of a meme is stored like any other and read back unchanged", (t) => {
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const { dir, store, quiz } = setup(t, image);
  // The same photo in two places needs one file.
  quiz.questions[0].meme = { image, text: "Told you so", motion: "glide" };
  const checked = validate(quiz);
  store.save(checked);
  assert.deepEqual(store.get("photo"), checked);
  assert.equal(readdirSync(join(dir, "images")).length, 1);
  assert.ok(!store.encode(checked).includes(image.split(",")[1]));
});

test("a live game serves the photo of a meme from a random address", () => {
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const photos = new LivePhotos();
  const meme = { image, text: "Told you so", motion: "pop" as const };
  // item() has placeholders for photos, which no saved quiz contains.
  const plain = { ...item(0, "rating", []), image: undefined };
  const shown = photos.present({ ...plain, meme }).meme!;
  assert.match(shown.image!, /^\/photos\/[a-z0-9-]{36}(\.gif)?$/);
  assert.deepEqual(shown, { ...meme, image: shown.image });
  const file = photos.get(shown.image!.split("/")[2])!;
  assert.equal(file.type, "image/gif");
  assert.equal(file.bytes.toString("base64"), image.split(",")[1]);
  assert.ok(!("meme" in photos.present(plain)));
});

test("a photo that is used twice has one address, and a new game another", () => {
  const photos = new LivePhotos();
  const image = "data:image/png;base64,iVBORw0KGgo=";
  const question = { ...item(2), image, options: [{ text: "", image }] };
  const first = photos.present(question);
  assert.match(first.image!, /^\/photos\/[0-9a-f-]{36}$/);
  assert.equal(first.options[0].image, first.image);
  assert.equal(photos.present(question).image, first.image);
  photos.clear();
  assert.equal(photos.get(first.image!.slice(8)), undefined);
  assert.notEqual(photos.present(question).image, first.image);
});

test("a cover is stored as a file, and the library can fetch it alone", (t) => {
  const { dir, store, quiz } = setup(t, unusual);
  const cover = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  store.save({ ...quiz, image: cover });
  assert.equal(store.get("photo")?.image, cover);
  assert.equal(readdirSync(join(dir, "images")).length, 2);
  assert.equal(store.cover("photo"), cover);
  const [listed] = store.list();
  assert.equal(listed.cover, true);
  assert.ok(!JSON.stringify(listed).includes("data:"), "a list has no photos");
  store.save({ ...quiz, id: "bare" });
  assert.equal(store.cover("bare"), undefined);
  assert.equal(store.cover("nowhere"), undefined);
  assert.ok(!("cover" in store.list().find(({ id }) => id === "bare")!));
  // As with every other photo, the quiz is named when the file is gone.
  rmSync(join(dir, "images", createHash("sha256").update(cover).digest("hex")));
  const warnings: string[] = [];
  assert.deepEqual(
    store.list(warnings).map(({ id }) => id),
    ["bare"],
  );
  assert.match(warnings.join(), /^Quiz photo is unavailable/);
  assert.throws(() => store.cover("photo"), /backup/);
});

test("a cover can be fetched alone, and stays at home when a quiz is assigned", async (t) => {
  const cover = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const { dir, store, quiz } = setup(t, cover);
  store.save({ ...quiz, image: cover });
  const app = await launch(dir, 0);
  t.after(() => app.close());
  const post = async (action: string, id: string, token = app.secret) => {
    const response = await fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token && { authorization: "Bearer " + token }),
      },
      body: JSON.stringify({ id }),
    });
    return { status: response.status, body: await response.json() };
  };
  assert.deepEqual((await post("cover", "photo")).body, { image: cover });
  assert.deepEqual((await post("cover", "nowhere")).body, {});
  assert.equal((await post("cover", "photo", "")).status, 403);
  const { id } = (await post("assign", "photo")).body;
  const task = (await post("task", id, "")).body;
  assert.equal(task.questions[0].image, cover);
  assert.ok(!("image" in task), "guests at home would only wait for it");
});
