import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { io } from "socket.io-client";
import { launch } from "../src/server.ts";
import { validate } from "../src/quiz.ts";
import { starters } from "../src/starter.ts";
import { Store } from "../src/store.ts";
import type { Quiz, State } from "../src/types.ts";

// A library with far more photos than the server could put in one answer.

const photo = (letter: string) =>
  "data:image/jpeg;base64,/9j/" + letter.repeat(1_900_000);
const heavy = (id: string): Quiz => ({
  ...starters[0],
  id,
  title: "Heavy " + id,
  questions: [..."ABCD"].map((letter) => ({
    ...starters[0].questions[0],
    seconds: 5,
    image: photo(letter),
  })),
});

// The quizzes share their photo files, so that the disk stays small. The server
// cannot tell, and read each of them in full.
async function serve(t: TestContext, quizzes: number) {
  const dir = mkdtempSync(join(tmpdir(), "quiz-large-"));
  const store = new Store(dir);
  const stored = store.encode(validate(heavy("0")));
  store.close();
  const app = await launch(dir, 0);
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true });
  });
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(dir, "quizzes.sqlite"));
  const insert = db.prepare("INSERT INTO quizzes VALUES (?,?)");
  for (let i = 0; i < quizzes; i++)
    insert.run(
      "heavy-" + i,
      JSON.stringify({ ...JSON.parse(stored), id: "heavy-" + i }),
    );
  db.close();
  const post = (action: string, body: object = {}) =>
    fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + app.secret,
      },
      body: JSON.stringify(body),
    });
  const data = async (action: string, body: object = {}) => {
    const response = await post(action, body);
    assert.equal(response.status, 200, action);
    return response.json();
  };
  return { ...app, dir, post, data };
}

test("a library of 70 large quizzes opens, and each quiz still has its photos", async (t) => {
  const { post, data } = await serve(t, 70);
  const response = await post("library", { summaries: true });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.ok(text.length < 100_000, `${text.length} characters for a list`);
  const { quizzes, warnings } = JSON.parse(text);
  assert.deepEqual(warnings, []);
  assert.equal(quizzes.length, 70 + starters.length);
  const { stamp, ...first } = quizzes[0];
  const { title, theme } = heavy("0");
  assert.deepEqual(first, { id: "heavy-69", title, theme, questions: 4 });
  const { quiz } = await data("quiz", { id: "heavy-69" });
  assert.deepEqual(quiz, { ...heavy("0"), id: "heavy-69" });
  // The way out when the disk is full.
  await data("delete", { id: "heavy-69", stamp });
  assert.equal(
    (await data("library", { summaries: true })).quizzes.length,
    69 + starters.length,
  );
});

test("an answer in the last second counts, also when a second host opens a large library", async (t) => {
  const { url, secret, data } = await serve(t, 40);
  const [question] = starters[0].questions;
  const quick = { ...starters[0], questions: [{ ...question, seconds: 5 }] };
  const { id } = await data("save", { quiz: { ...quick, id: "" } });
  const connect = (token?: string) => {
    const socket = io(url, { auth: { token }, transports: ["websocket"] });
    t.after(() => socket.disconnect());
    return socket;
  };
  const [host, phone] = [connect(secret), connect()];
  const send = (socket: typeof host, event: string, body: object) =>
    socket.timeout(8000).emitWithAck(event, body);
  const { pin } = await send(host, "start", { id });
  await send(phone, "join", { pin, name: "Ari" });
  const asked = new Promise<State>((resolve) =>
    phone.on("state", (s: State) => s.phase === "question" && resolve(s)),
  );
  await send(host, "next", { pin, index: 0, phase: "lobby" });
  const { deadline } = await asked;
  // The clock jumps to one second before the time is up and then goes on. A jump
  // of more than eleven seconds would look like a lost connection to the phone.
  const real = Date.now;
  const jump = deadline - 1000 - real();
  Date.now = () => real() + jump;
  t.after(() => (Date.now = real));
  await data("library", { summaries: true });
  const reply = await send(phone, "vote", { index: 0, answer: [0] });
  assert.equal(reply.error, undefined);
});

test("a quiz whose photo is gone is named in a warning, and the others stay", async (t) => {
  const { dir, data, post } = await serve(t, 1);
  const lone = heavy("lone");
  lone.questions = [{ ...lone.questions[0], image: photo("E") }];
  const before = new Set(readdirSync(join(dir, "images")));
  await data("save", { quiz: lone });
  const [added] = readdirSync(join(dir, "images")).filter(
    (file) => !before.has(file),
  );
  rmSync(join(dir, "images", added));
  const { quizzes, warnings } = await data("library", { summaries: true });
  assert.equal(quizzes.length, 1 + starters.length);
  assert.match(warnings.join(), /^Quiz lone is unavailable/);
  assert.equal((await post("quiz", { id: "lone" })).status, 422);
  assert.equal((await post("quiz", { id: "nowhere" })).status, 404);
});

test("a draft from a page that was open during the update can still be saved", async (t) => {
  const { data, post } = await serve(t, 1);
  // Earlier pages know a quiz by the checksum of all of it.
  const known = (quiz: Quiz) =>
    createHash("sha256").update(JSON.stringify(quiz)).digest("hex");
  const { quiz, version } = await data("quiz", { id: "heavy-0" });
  assert.equal(version, known(quiz));
  const saved = { ...quiz, title: "Edited before the update" };
  await data("save", { quiz: saved, version: known(quiz) });
  assert.equal(
    (await post("delete", { id: quiz.id, version })).status,
    409,
    "the version from before the edit",
  );
  await data("delete", { id: quiz.id, version: known(saved) });
  await data("delete", { id: quiz.id, version: known(saved) });
});

test("a quiz that changed elsewhere is not deleted from an old list", async (t) => {
  const { data, post } = await serve(t, 1);
  const stampOf = async () =>
    (await data("library", { summaries: true })).quizzes.find(
      (q: Quiz) => q.id === "heavy-0",
    ).stamp;
  const old = await stampOf();
  const { quiz, version } = await data("quiz", { id: "heavy-0" });
  const reply = await data("save", {
    quiz: { ...quiz, title: "New" },
    version,
  });
  assert.equal((await post("delete", { id: quiz.id, stamp: old })).status, 409);
  assert.equal(reply.stamp, await stampOf());
  await data("delete", { id: quiz.id, stamp: reply.stamp });
  // The reply can get lost, so the same again is no conflict.
  await data("delete", { id: quiz.id, stamp: reply.stamp });
});

test("refreshing a library from an older open page preserves its full quiz snapshots", async (t) => {
  const { data } = await serve(t, 1);
  const library = await data("library");
  const legacy = library.quizzes.find(({ id }: Quiz) => id === "heavy-0");
  assert.ok(
    Array.isArray(legacy.questions),
    "the old question picker maps the questions",
  );
  assert.equal(legacy.questions[0].image, photo("A"));
  const current = await data("quiz", { id: legacy.id });
  assert.equal(library.versions[legacy.id], current.version);
});
