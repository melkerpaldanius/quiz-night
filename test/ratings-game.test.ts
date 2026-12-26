import test from "node:test";
import assert from "node:assert/strict";
import { answerText } from "../src/answers.ts";
import { combineRatings } from "../src/ratings.ts";
import { describeRound } from "../src/report.ts";
import type { Question, State } from "../src/types.ts";
import { item } from "./question.ts";
import { party, room } from "./room.ts";

// Rate several things, played against the rules of a live game.
const courses = ["Starter", "Main course", "Dessert"];
const dinner = (texts = courses): Question => ({
  type: "ratings",
  prompt: "How was the dinner?",
  options: texts.map((text) => ({ text })),
  correct: [],
  seconds: 20,
});
const shown = (state: State) => state.question!.options.map(({ text }) => text);
// The best first, by name, with the average and how many rated it.
const averages = ({ question, results }: State) =>
  combineRatings(question!.options.length, results!).map(
    ({ index, average, votes }) => [
      question!.options[index].text,
      average,
      votes,
    ],
  );

async function reveal({ next, state }: ReturnType<typeof party>) {
  next();
  while (state().phase !== "results") await new Promise(setImmediate);
}

test("everyone rates the same list, and the room sees one average for each thing", async () => {
  const game = party(room([dinner()]), "Ari", "Bo", "Cleo", "Dani");
  const { host, phones, next, reports } = game;
  next();
  const lists = [
    [3, 5, 5],
    [2, 5, 0],
    [3, 3, 0],
  ];
  for (const [i, answer] of lists.entries()) {
    const { screen, send } = phones[i];
    assert.deepEqual(shown(screen.state!), courses, "the order of the host");
    assert.deepEqual(send("vote", { index: 0, answer }), {
      myCorrect: undefined,
    });
  }
  const again = game.device();
  again.send("join", { pin: game.pin, token: phones[1].token });
  assert.equal(again.screen.state!.voted, true, "after a reconnect");
  // Nothing tells how the others voted while the question is open.
  for (const { state } of [host.screen, again.screen]) {
    assert.equal(state!.results, undefined);
    assert.equal(state!.myCorrect, undefined);
    assert.deepEqual(state!.question!.correct, []);
  }
  await reveal(game);
  const late = game.device();
  late.send("join", { pin: game.pin, token: phones[2].token });
  for (const { state } of [host.screen, phones[3].screen, again.screen]) {
    assert.deepEqual(averages(state!), [
      ["Dessert", 5, 1],
      ["Main course", 13 / 3, 3],
      ["Starter", 8 / 3, 3],
    ]);
    assert.equal(state!.participants, 4);
  }
  assert.deepEqual(
    averages(late.screen.state!),
    averages(host.screen.state!),
    "after a reconnect on the results",
  );
  next();
  const { responses, summary, answer } = describeRound(reports[0].rounds[0]);
  assert.equal(summary, "3 votes · 1 skipped");
  assert.equal(answer, "Dessert 5.0 (1 vote) · Main course 4.3 · Starter 2.7");
  assert.deepEqual(
    responses.map(({ text }) => text),
    [
      "Ari · Starter: 3, Main course: 5, Dessert: 5",
      "Bo · Starter: 2, Main course: 5",
      "Cleo · Starter: 3, Main course: 3",
    ],
  );
});

test("one thing is enough, and only a list for this question counts once", async () => {
  const game = party(room([dinner()]), "Ari");
  const [{ send }] = game.phones;
  game.next();
  const vote = (answer: unknown) => send("vote", { index: 0, answer }).error;
  for (const bad of [
    [],
    [0, 0, 0],
    [3],
    [3, 3],
    [3, 3, 3, 3],
    [6, 1, 1],
    [-1, 1, 1],
    [1.5, 1, 1],
    ["3", "3", "3"],
    "333",
  ])
    assert.equal(vote(bad), "Invalid answer", JSON.stringify(bad));
  assert.equal(vote([0, 0, 1]), undefined);
  assert.equal(vote([5, 5, 5]), "Already voted");
  await reveal(game);
  assert.deepEqual(averages(game.state()), [
    ["Dessert", 1, 1],
    ["Starter", 0, 0],
    ["Main course", 0, 0],
  ]);
});

test("in a mixed game everyone has the same new order, and every rating stays with its thing", async () => {
  const things = ["A", "B", "C", "D", "E", "F"];
  const orders = new Set<string>();
  for (let evening = 0; evening < 12; evening++) {
    const start = { mix: true };
    const game = party(room([dinner(things)], { start }), "Ari", "Bo");
    game.next();
    const asked = shown(game.state());
    orders.add(asked.join());
    for (const { screen, send } of game.phones) {
      assert.deepEqual(shown(screen.state!), asked);
      // A gets 1, B gets 2 and so on. Nobody rates F.
      const answer = asked.map((name) => (things.indexOf(name) + 1) % 6);
      assert.equal(send("vote", { index: 0, answer }).error, undefined);
    }
    await reveal(game);
    assert.deepEqual(averages(game.state()), [
      ["E", 5, 2],
      ["D", 4, 2],
      ["C", 3, 2],
      ["B", 2, 2],
      ["A", 1, 2],
      ["F", 0, 0],
    ]);
    game.next();
    const [{ question, results }] = game.reports[0].rounds;
    assert.deepEqual(
      answerText(question, results[0].answer).split(", ").sort(),
      ["A: 1", "B: 2", "C: 3", "D: 4", "E: 5"],
    );
  }
  assert.ok(orders.size > 4, "each game has an order of its own");
});

test("ratings leave points, places and streaks alone, and have no times", async () => {
  const golden = { ...dinner(), golden: true };
  const game = party(room([item(), golden, item()]), "Ari", "Bo");
  await game.play([0], [1]);
  const scores = () => game.phones.map(({ screen }) => screen.state!.me!.score);
  const before = scores();
  await game.play([5, 4, 3], [0, 0, 1]);
  assert.deepEqual(scores(), before);
  for (const { screen } of game.phones) {
    assert.equal(screen.state!.me!.movement, undefined);
    for (const { points, elapsedMs } of screen.state!.results!)
      assert.deepEqual([points, elapsedMs], [0, undefined]);
  }
  await game.play([0], [1]);
  assert.equal(game.phones[0].screen.state!.me!.streak, 2);
});

test("teams, title cards and a round without votes leave the ratings alone", async () => {
  const card = { ...item(0, "title", []), prompt: "Dinner", image: undefined };
  const game = party(room([card, dinner(), item()]), "Ari", "Bo", "Cleo");
  assert.equal(game.control("teams", { count: 2 }).error, undefined);
  game.next();
  assert.equal(game.state().phase, "card");
  await game.play();
  assert.deepEqual(game.state().results, []);
  assert.deepEqual(
    game.state().teams!.map(({ score }) => score),
    [0, 0],
  );
  await game.play([0]);
  game.next();
  const [round] = game.reports[0].rounds;
  assert.deepEqual(round.results, []);
  assert.equal(describeRound(round).answer, undefined);
});

test("with secret standings a phone gets the averages, but no names of others", async () => {
  const quiz = { secret: true };
  const game = party(room([dinner()], { quiz }), "Ari", "Bo", "Cleo");
  await game.play([5, 5, 0], [1, 2, 3], [4, 0, 0]);
  const all = averages(game.state());
  for (const { name, screen } of game.phones) {
    assert.deepEqual(averages(screen.state!), all);
    assert.deepEqual(
      screen.state!.results!.map((result) => result.name),
      [name, undefined, undefined],
    );
  }
});

test("a room of 100 ends with the same averages, whoever comes first", async () => {
  const names = Array.from({ length: 100 }, (_, i) => "Player " + i);
  const ways = [
    [1, 0, 5],
    [2, 4, 5],
    [0, 3, 0],
  ];
  const answers = names.map((_, i) => ways[i % 3]);
  for (const votes of [answers, answers.toReversed()]) {
    const game = party(room([dinner()]), ...names);
    await game.play(...votes);
    assert.equal(game.state().results!.length, 100);
    assert.deepEqual(averages(game.state()), [
      ["Dessert", 5, 67],
      ["Main course", (33 * 4 + 33 * 3) / 66, 66],
      ["Starter", (34 + 33 * 2) / 67, 67],
    ]);
  }
});
