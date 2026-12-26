import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { placements } from "../src/ends.ts";
import { blank } from "../src/quiz.ts";
import { describeRound } from "../src/report.ts";
import { launch } from "../src/server.ts";
import { answersCsv } from "../src/standings.ts";
import { teamNames } from "../src/teams.ts";
import type { Question, Quiz, State } from "../src/types.ts";
import { item } from "./question.ts";
import { party, room, untilPhase } from "./room.ts";

// Between two ends in a game and in an assignment. The rules of the line itself
// are in test/ends.test.ts.
const things = ["Swimming", "Hiking", "Reading"];
const ends = (patch: Partial<Question> = {}): Question => ({
  type: "ends",
  prompt: "Where does it belong?",
  ends: ["Beach", "Mountains"],
  options: things.map((text) => ({ text })),
  correct: [],
  seconds: 20,
  ...patch,
});
const averages = ({ question, results }: State) =>
  placements(question!.options.length, results!).map(({ average }) => average);

test("everyone gets the same line, and nobody sees a step before the reveal", async () => {
  const game = party(room([ends()]), "Ari", "Bo", "Cleo");
  const { host, phones, next, reports } = game;
  next();
  for (const { screen } of [host, ...phones])
    assert.deepEqual(screen.state!.question, ends());
  const steps = [
    [0, 10, 5],
    [1, 10, 5],
  ];
  assert.deepEqual(phones[0].send("vote", { index: 0, answer: steps[0] }), {
    myCorrect: undefined,
  });
  // One phone comes back after its answer, the other before it.
  const [ari, bo] = phones.map(({ token }) => {
    const phone = game.device();
    phone.send("join", { pin: game.pin, token });
    return phone;
  });
  assert.equal(ari.screen.state!.voted, true);
  assert.equal(!!bo.screen.state!.voted, false);
  assert.deepEqual(bo.screen.state!.question, ends());
  bo.send("vote", { index: 0, answer: steps[1] });
  for (const { screen } of [host, ari, bo, ...phones])
    for (const { results, myCorrect } of screen.log)
      assert.deepEqual([results, myCorrect], [undefined, undefined]);
  next();
  await untilPhase(game.state, "results");
  for (const { screen } of [host, ari, bo, phones[2]]) {
    assert.deepEqual(averages(screen.state!), [0.5, 10, 5]);
    assert.equal(screen.state!.participants, 3);
  }
  next();
  const [round] = reports[0].rounds;
  assert.deepEqual(round.question, ends());
  assert.deepEqual(
    round.results.map(({ name, answer, points }) => [name, answer, points]),
    [
      ["Ari", steps[0], 0],
      ["Bo", steps[1], 0],
    ],
  );
  assert.equal(describeRound(round).summary, "2 votes · 1 skipped");
});

test("only a step for every thing is an answer, and it counts once", async () => {
  const game = party(room([ends()]), "Ari");
  const [{ send }] = game.phones;
  game.next();
  const vote = (answer: unknown) => send("vote", { index: 0, answer }).error;
  for (const bad of [
    [],
    [1],
    [1, 2],
    [1, 2, 3, 4],
    [1, 2, 11],
    [1, 2, -1],
    [1, 2, 2.5],
    [1, 2, null],
    ["1", "2", "3"],
    "1,2,3",
    { length: 3 },
    null,
  ])
    assert.equal(vote(bad), "Invalid answer", JSON.stringify(bad));
  assert.equal(vote([7, 7, 7]), undefined);
  assert.equal(vote([0, 1, 2]), "Already voted");
  game.next();
  await untilPhase(game.state, "results");
  assert.deepEqual(
    game.state().results!.map(({ answer }) => answer),
    [[7, 7, 7]],
  );
  // Neither a word to hide nor a typed answer to approve.
  assert.ok(game.control("moderate", { word: "7" }).error);
  assert.ok(game.control("approve", { answer: "7", approved: true }).error);
});

test("a placing leaves points, places, teams and streaks alone, and has no times", async () => {
  const card = { ...blank("title"), prompt: "Opinions" };
  const questions = [item(), card, ends({ golden: true }), item()];
  const game = party(room(questions), "Ari", "Bo");
  assert.equal(game.control("teams", { count: 2 }).error, undefined);
  for (const [i, { send }] of game.phones.entries())
    send("team", { pin: game.pin, team: teamNames[i] });
  await game.play([0], [1]);
  const scores = () => [
    ...game.phones.map(({ screen }) => screen.state!.me!.score),
    ...game.state().teams!.map(({ score }) => score),
  ];
  const before = scores();
  game.next();
  assert.equal(game.state().phase, "card");
  // Steps that would be the right answer of the question before.
  await game.play([0, 0, 0], [1, 1, 1]);
  assert.deepEqual(scores(), before);
  for (const { screen } of game.phones) {
    assert.equal(screen.state!.me!.movement, undefined);
    for (const { points, elapsedMs } of screen.state!.results!)
      assert.deepEqual([points, elapsedMs], [0, undefined]);
  }
  await game.play([0], [1]);
  assert.equal(game.phones[0].screen.state!.me!.streak, 2);
});

test("a round without answers has no averages, and the game goes on", async () => {
  const game = party(room([ends(), item()]), "Ari");
  await game.play();
  assert.deepEqual(averages(game.state()), []);
  await game.play([0]);
  game.next();
  assert.deepEqual(game.reports[0].rounds[0].results, []);
});

test("a mixed game mixes the things for the whole room, but never the ends", async () => {
  const seen = new Set<string>();
  for (let evening = 0; evening < 30; evening++) {
    const start = { mix: true };
    const game = party(room([ends()], { start }), "Ari", "Bo");
    game.next();
    const { options } = game.state().question!;
    const texts = options.map(({ text }) => text);
    seen.add(texts.join());
    // Both put swimming at the beach, wherever it stands.
    const answer = texts.map((text) => (text === "Swimming" ? 0 : 9));
    for (const { screen, send } of game.phones) {
      assert.deepEqual(screen.state!.question!.options, options);
      assert.deepEqual(screen.state!.question!.ends, ["Beach", "Mountains"]);
      send("vote", { index: 0, answer });
    }
    game.next();
    await untilPhase(game.state, "results");
    game.next();
    for (const { text } of describeRound(game.reports[0].rounds[0]).responses)
      assert.match(text, /Swimming: 0 of 10, towards Beach/);
  }
  assert.ok(seen.size > 2, "each game has an order of its own");
});

test("with secret standings a phone gets the steps of the room, but no names", async () => {
  const quiz = { secret: true };
  const game = party(room([ends()], { quiz }), "Ari", "Bo", "Cleo");
  await game.play([0, 1, 2], [3, 2, 1], [10, 0, 10]);
  const all = averages(game.state());
  for (const { name, screen } of game.phones) {
    assert.deepEqual(averages(screen.state!), all);
    assert.deepEqual(
      screen.state!.results!.map((result) => result.name),
      [name, undefined, undefined],
    );
  }
});

test("a room of 100 that is split in two keeps every mark", async () => {
  const names = Array.from({ length: 100 }, (_, i) => "Player " + i);
  const game = party(room([ends()]), ...names);
  await game.play(...names.map((_, i) => [i % 2 ? 10 : 0, 5, i % 11]));
  for (const { screen } of [game.host, game.phones[99]]) {
    const [split, agreed] = placements(3, screen.state!.results!);
    assert.deepEqual([split.average, agreed.average], [5, 5]);
    assert.deepEqual(split.counts, [50, 0, 0, 0, 0, 0, 0, 0, 0, 0, 50]);
    assert.equal(agreed.counts[5], 100);
  }
});

async function serve(t: TestContext, dir: string) {
  const app = await launch(dir, 0);
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= app.close());
  t.after(close);
  const post = (action: string, body: object = {}) =>
    fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + app.secret,
      },
      body: JSON.stringify(body),
    });
  const data = async (action: string, body?: object) => {
    const response = await post(action, body);
    assert.ok(response.ok, await response.clone().text());
    return response.json();
  };
  return { close, post, data };
}

test("an assignment takes a step for every thing, and all of it survives a restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-ends-"));
  const { data, post, close } = await serve(t, dir);
  const scored = item(2);
  scored.options = [{ text: "One" }, { text: "Two" }];
  delete scored.image;
  const quiz: Quiz = {
    id: "",
    title: "Opinions",
    theme: "#005050",
    music: false,
    questions: [ends(), scored],
  };
  const { id } = await data("save", { quiz });
  const task = await data("assign", { id });
  const sent = await data("task", { id: task.id });
  assert.deepEqual(sent.questions[0], ends());
  const submit = (answer: unknown) =>
    post("submit", { id: task.id, name: "Bo", answers: [answer, [0]] });
  for (const bad of [[], [1, 2], [1, 2, 11], [1, 2, 0.5], "1,2,3"])
    assert.equal((await submit(bad)).status, 400, JSON.stringify(bad));
  assert.deepEqual(await (await submit([0, 5, 10])).json(), { score: 1000 });
  await close();
  const again = await serve(t, dir);
  const saved = await again.data("quiz", { id });
  assert.deepEqual(saved.quiz.questions, quiz.questions);
  const { reports } = await again.data("library");
  const { rounds } = await again.data("report", { id: reports[0].id });
  assert.deepEqual(rounds[0].question, ends());
  assert.match(
    answersCsv(rounds),
    /"Bo","Swimming: 0 of 10, towards Beach · Hiking: 5 of 10, in the middle · Reading: 10 of 10, towards Mountains",,\r\n/,
  );
});
