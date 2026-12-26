import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LivePhotos } from "../src/photos.ts";
import { launch } from "../src/server.ts";
import { Store, UnreadableSnapshot } from "../src/store.ts";
import type { Question, Quiz } from "../src/types.ts";
import { mp3, soundUrl, wav } from "./sound.ts";

// Where a sound clip is kept, and who gets it back.
const clip = soundUrl("wav", wav(0.1));
const question: Question = {
  type: "single",
  prompt: "Which song?",
  options: [{ text: "Waterloo" }, { text: "Fernando" }],
  correct: [0],
  seconds: 20,
};
const quiz = (questions: Question[], id = "tunes"): Quiz => ({
  id,
  title: "Name that tune",
  theme: "#005050",
  music: false,
  questions,
});

function folder(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "quiz-clips-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, files: () => readdirSync(join(dir, "images")) };
}

async function serve(t: TestContext) {
  const { dir, files } = folder(t);
  const app = await launch(dir, 0);
  t.after(() => app.close());
  const post = async (action: string, body: object = {}) => {
    const response = await fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + app.secret,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const data = async (action: string, body: object = {}) => {
    const { status, body: answer } = await post(action, body);
    assert.equal(status, 200, action + " · " + answer.error);
    return answer;
  };
  return { dir, files, post, data };
}

test("a clip is a file of its own, once, and comes back unchanged", (t) => {
  const { dir, files } = folder(t);
  const store = new Store(dir);
  t.after(() => store.close());
  const other = soundUrl("mpeg", mp3(2));
  const saved = quiz([
    { ...question, clip },
    { ...question, clip },
    { ...question, clip: other },
    question,
  ]);
  store.save(saved);
  assert.deepEqual(store.get(saved.id), saved);
  assert.equal(files().length, 2);
  const body = store.encode(saved);
  assert.ok(body.length < 1500 && !body.includes(clip.slice(-40)));
});

test("a quiz without clips is saved as before, to the letter", (t) => {
  const { dir } = folder(t);
  const store = new Store(dir);
  t.after(() => store.close());
  assert.equal(
    store.encode(quiz([question])),
    '{"id":"tunes","title":"Name that tune","theme":"#005050","music":false,"questions":[{"type":"single","prompt":"Which song?","options":[{"text":"Waterloo"},{"text":"Fernando"}],"correct":[0],"seconds":20}]}',
  );
});

test("a quiz, its assignment and the report share the clip, and outlive the quiz", async (t) => {
  const { files, data } = await serve(t);
  const { id: key, version } = await data("save", {
    quiz: quiz([{ ...question, clip }]),
  });
  const { id } = await data("assign", { id: key });
  await data("delete", { id: key, version });
  const { questions } = await data("task", { id });
  // It is played alone on that device, which gets everything but the answer.
  assert.equal(questions[0].clip, clip);
  assert.deepEqual(questions[0].correct, []);
  await data("submit", { id, name: "Sam", answers: [[0]] });
  const { reports } = await data("library");
  const report = await data("report", { id: reports[0].id });
  assert.equal(report.rounds[0].question.clip, clip);
  assert.equal(files().length, 1);
});

test("the library lists a quiz without its sounds, and opens it with them", async (t) => {
  const { data } = await serve(t);
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const saved = { ...quiz([{ ...question, clip }, question]), image };
  await data("save", { quiz: saved });
  const list = await data("library", { summaries: true });
  const { stamp, ...first } = list.quizzes[0];
  const { id, title, theme } = saved;
  assert.deepEqual(first, { id, title, theme, questions: 2, cover: true });
  assert.ok(!JSON.stringify(list).includes("audio"));
  assert.deepEqual((await data("quiz", { id })).quiz, saved);
});

test("a missing clip is explained like a missing photo, and other quizzes open", async (t) => {
  const { dir, files, post, data } = await serve(t);
  await data("save", { quiz: quiz([{ ...question, clip }]) });
  await data("save", { quiz: quiz([question], "plain") });
  const { id } = await data("assign", { id: "tunes" });
  await data("submit", { id, name: "Sam", answers: [[0]] });
  const { reports } = await data("library");
  for (const name of files()) rmSync(join(dir, "images", name));
  // The library of today, and that of a page open since before an update.
  for (const body of [{ summaries: true }, {}]) {
    const { quizzes, warnings } = await data("library", body);
    const ids = quizzes.map((q: Quiz) => q.id);
    assert.ok(ids.includes("plain") && !ids.includes("tunes"));
    assert.match(warnings[0], /Quiz tunes is unavailable.*sound/);
  }
  for (const [action, body] of [
    ["quiz", { id: "tunes" }],
    ["task", { id }],
    ["report", { id: reports[0].id }],
  ] as const) {
    const { status, body: answer } = await post(action, body);
    assert.equal(status, 422, action);
    assert.match(answer.error, /sound.*backup/);
  }
});

test("a clip in the database that is no reference to a file is not trusted", (t) => {
  const { dir } = folder(t);
  const store = new Store(dir);
  t.after(() => store.close());
  // Version 1 kept photos inside reports. Clips never were.
  for (const clip of ["data:audio/wav;base64,UklGRg==", "x,../../secret", "x"])
    assert.throws(
      () => store.decode(JSON.stringify(quiz([{ ...question, clip }]))),
      UnreadableSnapshot,
    );
});

test("a refused clip leaves the saved quiz as it was", async (t) => {
  const { post, data } = await serve(t);
  const before = quiz([{ ...question, clip }]);
  const { version } = await data("save", { quiz: before });
  const large = Buffer.concat([wav(0.1), Buffer.alloc(1024 * 1024)]);
  for (const [wrong, reason] of [
    [soundUrl("ogg", Buffer.from("OggS")), /MP3, M4A, AAC, WAV or FLAC/],
    [soundUrl("wav", large), /1 MB/],
  ] as const) {
    const after = quiz([{ ...question, clip: wrong }]);
    const { status, body } = await post("save", { quiz: after, version });
    assert.equal(status, 400);
    assert.match(body.error, reason);
  }
  assert.deepEqual((await data("quiz", { id: "tunes" })).quiz, before);
});

test("a live game serves a clip from a random address, and says nothing where there is none", () => {
  const photos = new LivePhotos();
  const shown = photos.present({ ...question, clip });
  assert.match(shown.clip!, /^\/photos\/[a-f0-9-]{36}$/);
  const file = photos.get(shown.clip!.split("/")[2])!;
  assert.equal(file.type, "audio/wav");
  assert.ok(file.bytes.equals(wav(0.1)));
  assert.ok(!("clip" in photos.present(question)));
});
