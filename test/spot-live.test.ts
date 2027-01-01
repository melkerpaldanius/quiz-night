import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blank } from "../src/quiz.ts";
import { launch } from "../src/server.ts";
import { teamNames } from "../src/teams.ts";
import type { Question, Quiz, State } from "../src/types.ts";
import { party, room, until } from "./room.ts";

// Find the spot in a game and in an assignment. The rules of the circle itself
// are in test/spot.test.ts.
const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const spot = (patch: Partial<Question> = {}): Question => ({
  type: "spot",
  prompt: "Where is Lisbon?",
  image,
  options: [],
  correct: [4321, 8765, 1234, 10_000, 6789],
  seconds: 20,
  ...patch,
});
const hit = [4321, 8765];
const near = [5555, 8765];
const miss = [5556, 8765];

const beforeReveal = ({ phase }: State) =>
  !["spotlight", "results", "finished"].includes(phase);

// What a message says, without the numbers that can hold any digits by chance.
function said(message: Partial<State> = {}) {
  const { pin: _, serverTime: __, deadline: ___, ...rest } = message;
  return JSON.stringify(rest);
}

test("no screen gets the circle before the reveal, also after a reconnect", async () => {
  const { device, host, pin, phones, state, next } = party(
    room([spot()]),
    "Ari",
    "Bo",
  );
  const [ari, bo] = phones;
  next();
  ari.send("vote", { index: 0, answer: hit });
  // One phone comes back after its answer, the other before it. So does the TV.
  const again = [ari, bo].map(({ token }) => {
    const phone = device();
    assert.equal(phone.send("join", { pin, token }).error, undefined);
    return phone;
  });
  const tv = device(true);
  tv.send("resume", { pin });
  assert.equal(again[0].screen.state!.voted, true);
  assert.equal(again[0].screen.state!.myCorrect, undefined);
  assert.equal(
    again[1].send("vote", { index: 0, answer: miss }).error,
    undefined,
  );
  next();
  await until(() => state().phase === "results");
  for (const { screen } of [host, tv, ari, bo, ...again]) {
    const early = screen.log.filter(beforeReveal);
    const asked = early.filter(({ question }) => question);
    assert.ok(asked.some(({ phase }) => phase === "locked"));
    for (const { question, results } of asked) {
      assert.deepEqual(question, spot({ correct: [] }));
      assert.equal(results, undefined);
    }
    // Whatever else a message carries, it holds none of these numbers.
    for (const [, message] of screen.events) {
      if (message?.phase && !beforeReveal(message)) continue;
      assert.doesNotMatch(said(message), /4321|8765|1234|6789/);
    }
    assert.deepEqual(screen.state!.question!.correct, spot().correct);
  }
});

test("a position that is none is refused, and the player can still answer", async () => {
  const { phones, next, state } = party(room([spot()]), "Ari");
  next();
  const [ari] = phones;
  for (const answer of [
    [-1, 0],
    [0, 10_001],
    [0.5, 0],
    [NaN, 0],
    [1],
    [1, 2, 3],
    spot().correct,
    ["4321", "8765"],
    "4321,8765",
    null,
    {},
  ])
    assert.match(
      ari.send("vote", { index: 0, answer }).error ?? "",
      /Invalid answer/,
      JSON.stringify(answer),
    );
  assert.deepEqual(ari.send("vote", { index: 0, answer: hit }), {
    myCorrect: undefined,
  });
  assert.match(
    ari.send("vote", { index: 0, answer: hit }).error ?? "",
    /Already voted/,
  );
  assert.equal(state().question!.correct.length, 0);
});

test("marks earn points, streaks and a place in the report like other answers", async () => {
  const game = party(room([spot(), spot({ golden: true })]), "Ari", "Bo");
  const replies = await game.play(near, miss);
  assert.deepEqual(replies, [{ myCorrect: undefined }, { myCorrect: undefined }]);
  await game.play(hit, undefined);
  const [first, second] = game.state().ranks;
  assert.deepEqual([first.name, first.streak], ["Ari", 2]);
  assert.ok(first.score > 2900 && first.score <= 3000, String(first.score));
  assert.deepEqual([second.score, second.streak], [0, 0]);
  game.next();
  const [report] = game.reports;
  assert.deepEqual(
    report.rounds.map(({ question }) => question),
    [spot(), spot({ golden: true })],
  );
  const [ari, bo] = report.rounds[0].results;
  assert.deepEqual([ari.name, ari.answer], ["Ari", near]);
  assert.equal(typeof ari.elapsedMs, "number");
  assert.deepEqual([bo.name, bo.answer, bo.points], ["Bo", miss, 0]);
});

test("a slow mark earns less, unless everyone gets the same points", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  for (const [samePoints, earned] of [
    [undefined, 750],
    [true, 1000],
  ] as const) {
    const game = party(room([spot()], { quiz: { samePoints } }), "Ari");
    game.next();
    t.mock.timers.tick(10_000);
    game.phones[0].send("vote", { index: 0, answer: hit });
    game.next();
    for (let i = 0; i < 3; i++) t.mock.timers.tick(1);
    assert.equal(game.state().phase, "results");
    assert.equal(game.state().ranks[0].score, earned);
  }
});

test("a break between two photos gives no circle away, and teams score the marks", async () => {
  const later = spot({ correct: [2222, 3333, 777, 10_000, 5151] });
  const pause = { ...blank("title"), prompt: "Break" };
  const quiz = { samePoints: true };
  const game = party(room([spot(), pause, later], { quiz }), "Ari", "Bo");
  assert.equal(game.control("teams", { count: 2 }).error, undefined);
  for (const [i, { send }] of game.phones.entries())
    send("team", { pin: game.pin, team: teamNames[i] });
  await game.play(hit, miss);
  game.next();
  assert.equal(game.state().phase, "card");
  // A phone that comes back during the break knows no more than the others.
  const back = game.device();
  back.send("join", { pin: game.pin, token: game.phones[1].token });
  for (const { screen } of [game.host, ...game.phones, back]) {
    assert.equal(screen.state!.question!.prompt, "Break");
    assert.doesNotMatch(said(screen.state), /4321|8765|1234/);
  }
  // The place in the quiz counts the card, as the messages of a phone do.
  await game.play([2222, 3333], [2222, 3333]);
  assert.equal(game.state().index, 2);
  for (const { screen } of [game.host, ...game.phones, back])
    for (const [, message] of screen.events)
      if (message?.index !== 2 || beforeReveal(message))
        assert.doesNotMatch(said(message), /3333|5151/);
  assert.deepEqual(
    game.state().teams!.map(({ name, score }) => [name, score]),
    [
      [teamNames[0], 2000],
      [teamNames[1], 1000],
    ],
  );
  game.next();
  assert.equal(game.reports[0].rounds.length, 2);
});

test("with secret standings no phone can link a mark to someone else", async () => {
  const game = party(
    room([spot()], { quiz: { secret: true } }),
    "Ari",
    "Bo",
    "Cleo",
  );
  await game.play(near, miss, hit);
  const { question, results } = game.phones[1].screen.state!;
  assert.deepEqual(question, spot());
  assert.equal(results![0].name, "Bo");
  assert.deepEqual(results!.slice(1), [
    { answer: hit, points: 1 },
    { answer: near, points: 1 },
  ]);
});

async function serve(t: test.TestContext, dir: string) {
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

test("an assignment holds no circle, refuses what is no position and counts the rest", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-spot-"));
  const { data, post, close } = await serve(t, dir);
  const quiz: Quiz = {
    id: "",
    title: "Maps",
    theme: "#005050",
    music: false,
    questions: [spot(), spot({ golden: true })],
  };
  const { id } = await data("save", { quiz });
  const task = await data("assign", { id });
  const sent = await data("task", { id: task.id });
  assert.deepEqual(
    sent.questions,
    quiz.questions.map((q) => ({ ...q, correct: [] })),
  );
  assert.doesNotMatch(JSON.stringify(sent), /4321|8765|1234|6789/);
  for (const answers of [[hit], [hit, [0.5, 0]], [hit, [-1, 0]], [hit, "x"]]) {
    const refused = await post("submit", { id: task.id, name: "Bo", answers });
    assert.equal(refused.status, 400, JSON.stringify(answers));
  }
  const answers = [miss, hit];
  const { score } = await data("submit", { id: task.id, name: "Bo", answers });
  assert.equal(score, 2000);
  await close();
  // The quiz, the assignment and the report are still whole after a restart.
  const again = await serve(t, dir);
  const { reports } = await again.data("library");
  const saved = await again.data("quiz", { id });
  assert.deepEqual(saved.quiz.questions, quiz.questions);
  const { rounds } = await again.data("report", { id: reports[0].id });
  assert.deepEqual(rounds[1].question, quiz.questions[1]);
  assert.deepEqual(rounds[0].results, [
    { name: "Bo", answer: miss, points: 0 },
  ]);
});
