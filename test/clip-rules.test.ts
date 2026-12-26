import test from "node:test";
import assert from "node:assert/strict";
import { LivePhotos } from "../src/photos.ts";
import { blank } from "../src/quiz.ts";
import type { Question, State } from "../src/types.ts";
import { party, room, until } from "./room.ts";
import { soundUrl, wav } from "./sound.ts";

// Who is told of a sound clip, who waits for it, and what is kept of it.
const clip = soundUrl("wav", wav(0.05));
const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const ask = (patch: Partial<Question> = {}): Question => ({
  type: "single",
  prompt: "Which song?",
  options: [{ text: "Waterloo" }, { text: "Fernando" }],
  correct: [0],
  seconds: 20,
  ...patch,
});
const address = /^\/photos\/[a-f0-9-]{36}$/;

type Setup = Parameters<typeof room>[1];
function play(questions: Question[], setup: Setup = {}) {
  const photos = new LivePhotos();
  const game = party(room(questions, { photos, ...setup }), "Ari", "Bo");
  const { host, phones, state, pin } = game;
  const ready = (device: typeof host = host) =>
    device.tell("picturesReady", { pin, index: state().index });
  const [ari, bo] = phones;
  return { ...game, ari, bo, ready };
}
const words = (events: unknown) => JSON.stringify(events);

test("a phone is told that there is a sound, and never gets it", async () => {
  const meme = { image, text: "Mamma mia", motion: "pop" as const };
  const question = ask({ clip, image, meme, golden: true });
  const game = play([question, ask()], { timings: undefined });
  const { host, ari, bo, ready, next, pin } = game;
  next();
  assert.equal(ari.screen.state!.phase, "loading");
  assert.equal(ari.screen.state!.listen, true);
  assert.equal(ari.screen.state!.pictures!.length, 1);
  [host, ari, bo].forEach(ready);
  await until(() => ari.screen.state!.phase === "question");
  assert.equal(ari.screen.state!.listen, true);
  assert.match(host.screen.state!.question!.clip!, address);
  // Someone reloads the page, and someone else joins late.
  const [back, late] = [game.device(), game.device()];
  back.send("join", { pin, name: "Ari", token: ari.token });
  late.send("join", { pin, name: "Cleo" });
  assert.equal(back.screen.state!.listen, true);
  next();
  await until(() => ari.screen.state!.phase === "results");
  assert.match(host.screen.state!.question!.clip!, address);
  next();
  const url = host.screen.log.find((s) => s.clip)!.clip!;
  for (const { screen } of [ari, bo, back, late]) {
    const all = words(screen.events);
    assert.ok(!all.includes("clip"), "the field");
    assert.ok(!all.includes(url), "the address");
    assert.ok(!all.includes("audio"), "the sound");
  }
  assert.equal(ari.screen.state!.phase, "question");
  assert.equal(ari.screen.state!.listen, undefined);
});

test("only the shared screens load a sound, and the phones hold up nobody", () => {
  const { host, ari, ready, next, state, device, pin } = play([ask({ clip })]);
  const second = device(true);
  second.send("resume", { pin });
  next();
  assert.equal(state().phase, "loading");
  assert.equal(state().waiting, 2);
  assert.match(state().clip!, address);
  assert.deepEqual(state().pictures, []);
  assert.deepEqual(ari.screen.state!.pictures, []);
  // An old answer or a phone that has nothing to load opens no question.
  ready(ari);
  ready(host);
  ready(host);
  assert.equal(state().phase, "loading");
  ready(second);
  assert.equal(state().phase, "question");
  assert.equal(state().question!.clip, second.screen.state!.question!.clip);
  assert.equal(state().clip, undefined);
});

test("with a picture beside the sound, the phones are waited for as well", () => {
  const { host, ari, bo, ready, next, state } = play([ask({ clip, image })]);
  next();
  assert.equal(state().waiting, 3);
  assert.equal(state().pictures!.length, 1);
  assert.notEqual(state().pictures![0], state().clip);
  [host, ari].forEach(ready);
  assert.equal(state().phase, "loading");
  ready(bo);
  assert.equal(state().phase, "question");
});

test("a sound after a title card, with an open question, stays on the shared screen", async () => {
  const card = { ...blank("title"), prompt: "Round 1: Music", image };
  const open: Partial<Question> = { type: "open", options: [], correct: [] };
  const { host, ari, bo, ready, next, state } = play([
    card,
    ask({ ...open, clip }),
  ]);
  next();
  for (const { screen } of [host, ari]) {
    assert.equal(screen.state!.phase, "card");
    assert.equal(screen.state!.listen, undefined);
  }
  next();
  assert.equal(state().phase, "loading");
  assert.equal(state().waiting, 1);
  ready();
  assert.equal(ari.screen.state!.listen, true);
  ari.send("vote", { index: 1, answer: "The one about a battle" });
  next();
  await until(() => state().phase === "results");
  assert.match(state().question!.clip!, address);
  assert.equal(state().results!.length, 1);
  for (const { screen } of [ari, bo])
    assert.ok(!words(screen.events).includes("clip"));
});

test("a sound that does not arrive never holds the game", async (t) => {
  await t.test("a host starts anyway", () => {
    const { next, state } = play([ask({ clip })]);
    next();
    next();
    assert.equal(state().phase, "question");
  });
  await t.test("the screen that was loading it is gone", async () => {
    const { host, ari, device, pin, next } = play([ask({ clip })]);
    const second = device(true);
    second.send("resume", { pin });
    next();
    host.drop();
    second.drop();
    await until(() => ari.screen.state!.phase === "question");
  });
  await t.test("a game that moves on by itself does so here too", async () => {
    const timings = { lockedMs: 0, spotlightMs: 0, loadingMs: 20 };
    const { control, next, state } = play([ask({ clip })], { timings });
    control("pace", { seconds: 5 });
    next();
    assert.equal(state().phase, "loading");
    await until(() => state().phase === "question");
  });
});

test("a shared screen that comes back in the middle of a question gets the sound again", () => {
  const { host, ready, next, state, device, pin } = play([ask({ clip })]);
  next();
  ready();
  const { clip: before } = state().question!;
  host.drop();
  const again = device(true);
  again.send("resume", { pin });
  assert.equal(again.screen.state!.phase, "question");
  assert.equal(again.screen.state!.question!.clip, before);
});

test("the report keeps the sound of a question, also of a skipped one", async () => {
  const meme = { image, text: "", motion: "pop" as const };
  const question = ask({ clip, meme });
  const { host, ari, ready, next, control, state, reports } = play([
    question,
    question,
  ]);
  next();
  ready();
  ari.send("vote", { index: 0, answer: [0] });
  next();
  await until(() => state().phase === "results");
  next();
  ready(host);
  assert.equal(control("skip").error, undefined);
  const [{ rounds }] = reports;
  assert.equal(rounds.length, 2);
  assert.equal(rounds[0].question.clip, clip);
  assert.equal(rounds[1].question.clip, clip);
  assert.equal(rounds[1].skipped, true);
});

test("a question without a sound opens at once and sends what it always did", () => {
  const { host, ari, next, state } = play([ask()]);
  next();
  assert.equal(state().phase, "question");
  const sent = (state?: State) => Object.keys(JSON.parse(words(state)));
  for (const { screen } of [host, ari])
    for (const field of ["clip", "listen"]) {
      assert.ok(!sent(screen.state).includes(field));
      assert.ok(!words(screen.state!.question).includes(field));
    }
});
