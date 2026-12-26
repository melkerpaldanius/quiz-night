import test from "node:test";
import assert from "node:assert/strict";
import { blank } from "../src/quiz.ts";
import { teamNames } from "../src/teams.ts";
import type { Question } from "../src/types.ts";
import { item } from "./question.ts";
import { party, position, room } from "./room.ts";

// Title cards in a live game: a new round, a break, or a word of thanks.

const right = [0];
const card = (prompt: string, patch: Partial<Question> = {}): Question => ({
  ...blank("title"),
  prompt,
  ...patch,
});
const ask = (prompt: string): Question => ({ ...item(), prompt });
const same = { quiz: { samePoints: true } };

test("cards first, last and twice in a row are neither numbered nor reported", async () => {
  const questions = [
    card("Food"),
    ask("one"),
    ask("two"),
    card("Break", { text: "Back soon" }),
    card("Music"),
    ask("three"),
    card("Thanks"),
  ];
  const game = party(room(questions, same), "Ari", "Bo");
  const [ari] = game.phones;
  const seen: unknown[] = [];
  const look = () => {
    const { phase, index, cards, total, cardNext, question } = game.state();
    // Phones count along with the shared screen.
    for (const key of ["phase", "index", "cards", "total", "cardNext"] as const)
      assert.equal(ari.screen.state![key], game.state()[key], key);
    seen.push([question?.prompt, phase, index, cards, total, cardNext]);
  };
  for (const { type } of questions) {
    if (type === "title") game.next();
    else await game.play(right, [1]);
    look();
  }
  assert.deepEqual(seen, [
    ["Food", "card", 0, 1, 3, undefined],
    ["one", "results", 1, 1, 3, undefined],
    ["two", "results", 2, 1, 3, true],
    ["Break", "card", 3, 2, 3, true],
    ["Music", "card", 4, 3, 3, undefined],
    ["three", "results", 5, 3, 3, true],
    ["Thanks", "card", 6, 4, 3, undefined],
  ]);
  assert.equal(game.state().ranks[0].score, 3000);
  assert.equal(game.reports.length, 0);
  game.next();
  assert.equal(game.state().phase, "finished");
  const [{ rounds, ranks }] = game.reports;
  assert.deepEqual(
    rounds.map(({ question, results }) => [question.prompt, results.length]),
    [
      ["one", 2],
      ["two", 2],
      ["three", 2],
    ],
  );
  assert.deepEqual(
    ranks.map(({ name, score, streak }) => [name, score, streak]),
    [
      ["Ari", 3000, 3],
      ["Bo", 0, 0],
    ],
  );
});

test("a card waits for the host, takes no answers and has no clock", async () => {
  const game = party(room([card("Food"), ask("one")]), "Ari");
  const [ari] = game.phones;
  game.next();
  const { deadline, results, question } = game.state();
  assert.deepEqual([deadline, results], [0, undefined]);
  assert.deepEqual(question, card("Food"));
  assert.equal(
    ari.send("vote", { index: 0, answer: right }).error,
    "Voting is closed",
  );
  for (const [event, body] of [
    ["skip", {}],
    ["approve", { answer: "x", approved: true }],
    ["moderate", { word: null }],
  ] as const)
    assert.ok(game.control(event, body).error, event);
  assert.equal(game.state().phase, "card");
  // A second host who pressed the same button must not skip the question.
  const old = { pin: game.pin, ...position(game.state()) };
  game.next();
  assert.equal(game.state().phase, "question");
  assert.equal(
    game.host.send("next", old).error,
    "The game has already moved on.",
  );
});

test("someone who reloads or arrives during a card sees it", () => {
  const break_ = card("Break", { text: "Back soon" });
  const game = party(room([break_, ask("one")]), "Ari");
  game.next();
  game.phones[0].drop();
  const back = game.device();
  back.send("join", { pin: game.pin, token: game.phones[0].token });
  const late = game.device();
  assert.ok(late.send("join", { pin: game.pin, name: "Bo" }).token);
  const host = game.device(true);
  host.send("resume", { pin: game.pin });
  for (const { screen } of [back, late, host]) {
    assert.equal(screen.state!.phase, "card");
    assert.deepEqual(screen.state!.question, break_);
  }
  game.next();
  assert.equal(late.send("vote", { index: 1, answer: right }).error, undefined);
});

test("a game that moves on by itself waits at a card, and goes on after it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1 });
  const questions = [
    ask("one"),
    card("Break"),
    ask("two"),
    card("Thanks"),
    ask("three"),
  ];
  const game = party(room(questions, { timings: "real" }), "Ari");
  // Everyone answers, and the reveal plays out.
  function answer() {
    game.phones[0].send("vote", { index: game.state().index, answer: right });
    for (const ms of [1200, 1450, 2400]) t.mock.timers.tick(ms);
    assert.equal(game.state().phase, "results");
  }
  assert.equal(game.control("pace", { seconds: 5 }).error, undefined);
  game.next();
  answer();
  t.mock.timers.tick(5000);
  assert.equal(game.state().phase, "card");
  assert.equal(game.state().deadline, 0);
  t.mock.timers.tick(3_600_000);
  assert.equal(
    game.state().phase,
    "card",
    "a break lasts until the host is back",
  );
  game.next();
  assert.equal(game.state().phase, "question");
  answer();
  // The host does not wait for the countdown, which must not end the break.
  t.mock.timers.tick(2000);
  game.next();
  t.mock.timers.tick(3_600_000);
  assert.deepEqual(position(game.state()), { index: 3, phase: "card" });
  game.next();
  answer();
  t.mock.timers.tick(5000);
  assert.equal(game.state().phase, "finished");
});

test("the evening can end during a break, but not before the first question", async () => {
  const questions = [card("Food"), ask("one"), card("Break"), ask("two")];
  const game = party(room(questions, same), "Ari");
  game.next();
  assert.equal(game.control("podium").error, "Wait for the results.");
  assert.equal(game.reports.length, 0);
  await game.play(right);
  game.next();
  assert.equal(game.state().phase, "card");
  assert.equal(game.control("podium").error, undefined);
  assert.equal(game.state().phase, "finished");
  assert.equal(game.reports[0].rounds.length, 1);
  assert.equal(game.reports[0].ranks[0].score, 1000);
});

test("a quiz with only cards cannot start", () => {
  const { device } = room([card("Food"), card("Break")]);
  const host = device(true);
  const reply = host.send("start", { id: "rules" });
  assert.equal(reply.error, "Add a question to this quiz first.");
  assert.equal(reply.pin, undefined);
  assert.equal(host.screen.state, undefined);
});

test("a question that is skipped before a card is still the latest round", async () => {
  const cloud = { ...ask("Words?"), type: "cloud" as const, options: [] };
  const questions = [card("Food"), ask("one"), card("Break"), cloud];
  const game = party(room(questions, same), "Ari", "Bo");
  game.next();
  game.next();
  assert.equal(game.control("skip").error, undefined);
  assert.equal(game.state().phase, "card");
  await game.play("sunny", "windy");
  assert.equal(game.state().results!.length, 2);
  assert.equal(game.state().participants, 2);
  // Hiding a word works on this round, not on one that a card has shifted.
  assert.equal(game.control("moderate", { word: "windy" }).error, undefined);
  assert.equal(game.state().results!.length, 1);
  assert.equal(game.state().hasHiddenWords, true);
  game.next();
  assert.deepEqual(
    game.reports[0].rounds.map(({ question, skipped, results }) => [
      question.prompt,
      skipped,
      results.map(({ hidden }) => !!hidden),
    ]),
    [
      ["one", true, []],
      ["Words?", undefined, [false, true]],
    ],
  );
});

test("a typed answer after a card can be approved", async () => {
  const text = { ...ask("Who?"), type: "text" as const, options: [] };
  const questions = [card("Food"), { ...text, correct: "Beethoven" }];
  const game = party(room(questions, same), "Ari");
  game.next();
  await game.play("Bethoven");
  const approval = { answer: "bethoven", approved: true };
  assert.equal(game.control("approve", approval).error, undefined);
  assert.equal(game.state().ranks[0].score, 1000);
  game.next();
  const [round] = game.reports[0].rounds;
  assert.deepEqual(round.question.accept, ["bethoven"]);
});

test("the photo of a card holds nobody up, and one that fails can be tried again", () => {
  let broken = true;
  const photos = {
    clear() {},
    present(q: Question) {
      if (broken) throw Error("gone");
      return { ...q, image: "/photos/1" };
    },
  };
  const questions = [card("Food", { image: "data:," }), ask("one")];
  const game = party(room(questions, { photos }), "Ari");
  assert.equal(
    game.control("next").error,
    "Cannot load question photos or sound.",
  );
  assert.equal(game.state().phase, "lobby");
  broken = false;
  game.next();
  assert.equal(game.state().phase, "card");
  assert.equal(game.state().question!.image, "/photos/1");
  assert.equal(game.state().pictures, undefined);
});

test("a break gives nothing away while the standings are secret", async () => {
  const questions = [ask("one"), card("Break"), ask("two")];
  const game = party(room(questions, { quiz: { secret: true } }), "Ari", "Bo");
  await game.play(right, [1]);
  game.next();
  for (const { screen } of [game.host, ...game.phones]) {
    const { phase, ranks, results, previousOrder, me } = screen.state!;
    assert.equal(phase, "card");
    assert.deepEqual(
      ranks.map(({ score }) => score),
      [0, 0],
    );
    assert.deepEqual([results, previousOrder], [undefined, undefined]);
    assert.equal(me?.score ?? 0, 0);
  }
});

test("teams keep their scores through a break, and one who joins then plays the next question", async () => {
  const questions = [card("Food"), ask("one"), card("Break"), ask("two")];
  const game = party(room(questions, same), "Ari", "Bo");
  const [owls, foxes] = teamNames;
  assert.equal(game.control("teams", { count: 2 }).error, undefined);
  game.phones.forEach(({ send }, i) =>
    assert.equal(
      send("team", { pin: game.pin, team: teamNames[i] }).error,
      undefined,
    ),
  );
  const scores = () =>
    game.state().teams!.map(({ name, score }) => [name, score]);
  game.next();
  assert.deepEqual(scores(), [
    [owls, 0],
    [foxes, 0],
  ]);
  await game.play(right, [1]);
  game.next();
  assert.equal(game.state().phase, "card");
  assert.deepEqual(scores(), [
    [owls, 1000],
    [foxes, 0],
  ]);
  const late = game.device();
  late.send("join", { pin: game.pin, name: "Cleo" });
  assert.deepEqual(
    late.screen.state!.teams!.map(({ members }) => members),
    [["Ari", "Cleo"], ["Bo"]],
  );
  // The question before the break is not held against Cleo's team. The one
  // after it counts for everyone in it.
  await game.play(right, right);
  assert.deepEqual(scores(), [
    [owls, 1500],
    [foxes, 1000],
  ]);
  game.next();
  assert.equal(game.reports[0].teams![0].score, 1500);
});
