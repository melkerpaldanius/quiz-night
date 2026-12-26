import test from "node:test";
import assert from "node:assert/strict";
import { answerText } from "../src/answers.ts";
import { combineOrders } from "../src/favorites.ts";
import type { Question, State } from "../src/types.ts";
import { item } from "./question.ts";
import { party, room } from "./room.ts";

// Favorites in order, played against the rules of a live game.
const snacks = ["Popcorn", "Crisps", "Sweets", "Pizza"];
const favorites = (): Question => ({
  type: "favorites",
  prompt: "Which snack is best?",
  options: snacks.map((text) => ({ text })),
  correct: [],
  seconds: 20,
});
const shown = (state: State) => state.question!.options.map(({ text }) => text);
// The buttons that a player taps for these words, best first.
const taps = (state: State, ...words: string[]) =>
  words.map((word) => shown(state).indexOf(word));
const [popcorn, crisps, sweets, pizza] = snacks;
const orders = [
  [pizza, popcorn, crisps, sweets],
  [popcorn, pizza, sweets, crisps],
  [pizza, sweets, popcorn, crisps],
];

test("the room sees one mixed order, and every vote keeps its words to the report", async () => {
  const seen = new Set<string>();
  for (let evening = 0; evening < 12; evening++) {
    const game = party(room([favorites()]), "Ari", "Bo", "Cleo", "Dani");
    const { host, phones, next, reports } = game;
    next();
    const asked = shown(host.screen.state!);
    seen.add(asked.join());
    assert.deepEqual(asked.toSorted(), snacks.toSorted());
    for (const [i, words] of orders.entries()) {
      const { screen, send } = phones[i];
      assert.deepEqual(shown(screen.state!), asked);
      const answer = taps(screen.state!, ...words);
      assert.deepEqual(send("vote", { index: 0, answer }), {
        myCorrect: undefined,
      });
    }
    const again = game.device();
    again.send("join", { pin: game.pin, token: phones[1].token });
    assert.deepEqual(shown(again.screen.state!), asked, "after a reconnect");
    assert.equal(again.screen.state!.voted, true);
    // Nothing tells how the others voted while the question is open.
    for (const { state } of [host.screen, again.screen]) {
      assert.equal(state!.results, undefined);
      assert.equal(state!.myCorrect, undefined);
      assert.deepEqual(state!.question!.correct, []);
    }
    await reveal(game);
    for (const { state } of [host.screen, phones[3].screen, again.screen]) {
      const { question, results } = state!;
      assert.deepEqual(
        combineOrders(4, results!).map(({ index, place }) => [
          question!.options[index].text,
          place,
        ]),
        [
          [pizza, 1],
          [popcorn, 2],
          [sweets, 3],
          [crisps, 4],
        ],
      );
      assert.equal(state!.participants, 4);
    }
    next();
    const [round] = reports[0].rounds;
    assert.deepEqual(
      round.results.map(({ name, answer }) => [
        name,
        answerText(round.question, answer),
      ]),
      orders.map((words, i) => [phones[i].name, words.join(" → ")]),
    );
  }
  assert.ok(seen.size > 4, "each game has an order of its own");
});

async function reveal({ next, state }: ReturnType<typeof party>) {
  next();
  while (state().phase !== "results") await new Promise(setImmediate);
}

test("only a complete order is a vote, and it counts once", async () => {
  const game = party(room([favorites()]), "Ari");
  const [{ send }] = game.phones;
  game.next();
  const vote = (answer: unknown) => send("vote", { index: 0, answer }).error;
  for (const bad of [[], [0], [0, 1, 2], [0, 1, 2, 2], [0, 1, 2, 4], "0123"])
    assert.equal(vote(bad), "Invalid answer");
  assert.equal(vote([3, 2, 1, 0]), undefined);
  assert.equal(vote([0, 1, 2, 3]), "Already voted");
  await reveal(game);
  assert.deepEqual(
    game.state().results!.map(({ answer }) => answer),
    [[3, 2, 1, 0]],
  );
});

test("favorites leave points, places and streaks alone, and have no times", async () => {
  const golden = { ...favorites(), golden: true };
  const game = party(room([item(), golden, item()]), "Ari", "Bo");
  await game.play([0], [1]);
  const scores = () => game.phones.map(({ screen }) => screen.state!.me!.score);
  const before = scores();
  await game.play([0, 1, 2, 3], [3, 2, 1, 0]);
  assert.deepEqual(scores(), before);
  for (const { screen } of game.phones) {
    assert.equal(screen.state!.me!.movement, undefined);
    for (const { points, elapsedMs } of screen.state!.results!)
      assert.deepEqual([points, elapsedMs], [0, undefined]);
  }
  await game.play([0], [1]);
  assert.equal(game.phones[0].screen.state!.me!.streak, 2);
});

test("a round without votes has no order, and the game goes on", async () => {
  const game = party(room([favorites(), item()]), "Ari", "Bo");
  await game.play();
  assert.deepEqual(game.state().results, []);
  assert.equal(game.state().participants, 2);
  await game.play([0]);
  game.next();
  assert.deepEqual(game.reports[0].rounds[0].results, []);
});

test("with secret standings a phone gets the order of the room, but no names", async () => {
  const quiz = { secret: true };
  const game = party(room([favorites()], { quiz }), "Ari", "Bo", "Cleo");
  await game.play([0, 1, 2, 3], [3, 2, 1, 0], [0, 2, 1, 3]);
  const all = combineOrders(4, game.state().results!);
  for (const [i, { name, screen }] of game.phones.entries()) {
    const { results, me } = screen.state!;
    assert.deepEqual(combineOrders(4, results!), all);
    assert.deepEqual(
      results!.map((result) => result.name),
      [name, undefined, undefined],
      "phone " + i,
    );
    assert.equal(me!.score, 0);
  }
});

test("a room of 100 ends with one order, whoever comes first", async () => {
  const names = Array.from({ length: 100 }, (_, i) => "Player " + i);
  const ways = [
    [0, 1, 2, 3],
    [1, 0, 3, 2],
    [2, 1, 0, 3],
  ];
  const answers = names.map((_, i) => ways[i % 3]);
  const expected = combineOrders(
    4,
    answers.map((answer) => ({ answer })),
  );
  for (const votes of [answers, answers.toReversed()]) {
    const game = party(room([favorites()]), ...names);
    await game.play(...votes);
    assert.equal(game.state().results!.length, 100);
    assert.deepEqual(combineOrders(4, game.state().results!), expected);
  }
});
