import test from "node:test";
import assert from "node:assert/strict";
import { answerText } from "../src/answers.ts";
import { readAs } from "../src/text.ts";
import { awardsPoints, isScored } from "../src/scoring.ts";
import type { Answer, Question, Rank, Result, State } from "../src/types.ts";
import { blank } from "../src/quiz.ts";
import { item } from "./question.ts";
import {
  party,
  position,
  room,
  until,
  untilPhase,
  untilPhaseEnds,
} from "./room.ts";

// One host and a phone per vote. A missing vote is a player who skips.
function popularRoom(choices: (number | undefined)[], questions: Question[]) {
  const { device, reports } = room(questions);
  const host = device(true);
  const { pin } = host.send("start", { id: "rules" });
  const phones = choices.map((_, i) => {
    const phone = device();
    const { token } = phone.send("join", { pin, name: "Player " + i });
    return { ...phone, token };
  });
  const next = () => {
    const reply = host.send("next", { pin, ...position(host.screen.state!) });
    assert.equal(reply.error, undefined);
  };
  const vote = (list = choices) =>
    list.forEach((choice, i) => {
      if (choice === undefined) return;
      const { index } = host.screen.state!;
      const reply = phones[i].send("vote", { index, answer: [choice] });
      assert.deepEqual(reply, { myCorrect: undefined });
    });
  const results = () => untilPhase(() => host.screen.state, "results");
  const scores = () => phones.map((p) => p.screen.state!.me!.score);
  return { device, reports, host, phones, pin, next, vote, results, scores };
}

test("a name is taken regardless of capitals and outer spaces", () => {
  const { device } = room();
  const { pin } = device(true).send("start", { id: "rules" });
  assert.ok(device().send("join", { pin, name: "Åsa" }).token);
  for (const name of ["Åsa", "åSA", "  Åsa "])
    assert.match(device().send("join", { pin, name }).error ?? "", /taken/);
  assert.ok(device().send("join", { pin, name: "Asa" }).token);
});

test("two names that look the same cannot both join", () => {
  for (const [first, second] of [
    ["Åsa".normalize("NFC"), "Åsa".normalize("NFD")],
    ["Åsa".normalize("NFD"), "ÅSA".normalize("NFC")],
    ["O'Brien", "O’Brien"],
    ["Anna-Li", "Anna–Li"],
    ["Ann B", "Ann  B"],
    ["Ann B", "Ann\u00a0B"],
    ["Ann B", "Ann\u200b B"],
    ["Ann B", "An\u00adn B"],
    ["Ann B", "\u2060Ann B\u200d"],
  ]) {
    const { device } = room();
    const { pin } = device(true).send("start", { id: "rules" });
    assert.ok(device().send("join", { pin, name: first }).token);
    const reply = device().send("join", { pin, name: second });
    assert.match(reply.error ?? "", /taken/, second);
  }
});

test("a name needs something to see, and an emoji is enough", () => {
  const { device } = room();
  const { pin } = device(true).send("start", { id: "rules" });
  const join = (name: string) => device().send("join", { pin, name });
  for (const name of ["", " ", "\u200b", "\u2060\u2060", "\u3164", "\u2800"])
    assert.match(join(name).error ?? "", /Choose a name/, JSON.stringify(name));
  for (const name of ["👩‍👩‍👧", "🦉", "Å", "李", "."])
    assert.equal(join(name).error, undefined, name);
});

test("the order of anonymous votes does not follow the order of the players", async (t) => {
  const rounds = 20;
  const { device, reports } = room(
    Array.from({ length: rounds }, () => item(4, "anonymous", [])),
  );
  const host = device(true);
  const { pin } = host.send("start", { id: "rules" });
  const votes = [0, 1, 2, 3, 0, 1];
  const phones = votes.map((_, i) => {
    const phone = device();
    phone.send("join", { pin, name: "Player " + i });
    return phone;
  });
  // Someone could predict Math.random, so the order must not depend on it.
  t.mock.method(Math, "random", () => 0);
  const next = () => {
    const { index, phase } = host.screen.state!;
    assert.equal(host.send("next", { pin, index, phase }).error, undefined);
  };
  for (let index = 0; index < rounds; index++) {
    next();
    votes.forEach((choice, i) =>
      phones[i].send("vote", { index, answer: [choice] }),
    );
    next();
    await untilPhase(() => host.screen.state, "results");
  }
  next();
  const orders = reports[0].rounds.map(({ results }) =>
    results.map((r) => Number((r.answer as number[])[0])),
  );
  for (const order of orders)
    assert.deepEqual([...order].sort(), [...votes].sort(), "every vote counts");
  // One fixed order would show who voted for what. Six votes have 180 orders, so
  // 20 fair rounds are all alike once in 180 ** 19 games.
  const different = new Set(orders.map((order) => order.join()));
  assert.ok(
    different.size > 1,
    `all ${rounds} rounds came out as ${orders[0]}`,
  );
  host.send("end", { pin, index: rounds - 1, phase: "finished" });
});

test("everyone who voted for the most popular answer gets the same points", async () => {
  const question = item(3, "popular", []);
  const { reports, host, next, vote, results, scores } = popularRoom(
    [2, 0, 2, undefined],
    [question],
  );
  next();
  vote();
  next();
  await results();
  assert.deepEqual(scores(), [1000, 0, 1000, 0]);
  const { state } = host.screen;
  assert.deepEqual(state!.question!.correct, [2]);
  assert.equal(state!.participants, 4);
  next();
  const [round] = reports[0].rounds;
  assert.deepEqual(round.question, { ...question, correct: [2] });
  // No time is stored, because speed does not count.
  assert.deepEqual(round.results, [
    { answer: [2], points: 1000, name: "Player 0" },
    { answer: [0], points: 0, name: "Player 1" },
    { answer: [2], points: 1000, name: "Player 2" },
  ]);
  assert.deepEqual(question.correct, [], "the saved quiz stays without a key");
});

test("tied answers all score, and a vote without votes scores nobody", async () => {
  const question = item(4, "popular", []);
  const { host, next, vote, results, scores } = popularRoom(
    [1, 3, 1, 3, 0],
    [question, question],
  );
  next();
  vote();
  next();
  await results();
  assert.deepEqual(scores(), [1000, 1000, 1000, 1000, 0]);
  assert.deepEqual(host.screen.state!.question!.correct, [1, 3]);
  next();
  next();
  await results();
  assert.deepEqual(scores(), [1000, 1000, 1000, 1000, 0]);
  assert.deepEqual(host.screen.state!.question!.correct, []);
  assert.deepEqual(host.screen.state!.results, []);
});

test("the leading answer stays hidden until the reveal, even after a reconnect", async () => {
  const { device, host, phones, pin, next, vote, results } = popularRoom(
    [0, 0, 1],
    [item(2, "popular", [])],
  );
  function check(phase: string) {
    const phone = device();
    phone.send("join", { pin, token: phones[0].token });
    for (const { state } of [phone.screen, host.screen]) {
      assert.equal(state!.phase, phase);
      assert.deepEqual(state!.question!.correct, []);
      assert.equal(state!.results, undefined);
      assert.equal(state!.myCorrect, undefined);
      assert.ok(state!.ranks.every(({ score }) => score === 0));
    }
    assert.equal(phone.screen.state!.voted, true);
  }
  next();
  vote();
  check("question");
  next();
  check("locked");
  await results();
  const late = device();
  late.send("join", { pin, token: phones[0].token });
  assert.equal(late.screen.state!.me!.score, 1000);
  assert.deepEqual(late.screen.state!.question!.correct, [0]);
});

test("a popular vote neither adds to a streak nor breaks it", async () => {
  const single = item(2, "single", [0]);
  const { device } = room([single, item(2, "popular", []), single]);
  const host = device(true);
  const { pin } = host.send("start", { id: "rules" });
  const phones = ["Ari", "Bo", "Cleo"].map((name) => {
    const phone = device();
    phone.send("join", { pin, name });
    return phone;
  });
  const play = async (choices: number[]) => {
    host.send("next", { pin, ...position(host.screen.state!) });
    choices.forEach((choice, i) =>
      phones[i].send("vote", {
        index: host.screen.state!.index,
        answer: [choice],
      }),
    );
    host.send("next", { pin, ...position(host.screen.state!) });
    await untilPhase(() => host.screen.state, "results");
    return phones.map((p) => p.screen.state!.me!.streak);
  };
  assert.deepEqual(await play([0, 1, 1]), [1, 0, 0]);
  // Ari is outvoted and Bo wins. Neither changes a streak.
  assert.deepEqual(await play([0, 1, 1]), [1, 0, 0]);
  assert.deepEqual(await play([0, 0, 1]), [2, 1, 0]);
});

test("points from popular votes move players on the leaderboard", async () => {
  const question = item(2, "popular", []);
  const { host, phones, next, vote, results, scores } = popularRoom(
    [0, 0, 1],
    [question, question],
  );
  next();
  vote();
  next();
  await results();
  next();
  vote([0, 1, 1]);
  next();
  await results();
  assert.deepEqual(scores(), [1000, 2000, 1000]);
  // Places went from 1, 1, 3 to 2, 1, 2.
  assert.deepEqual(
    phones.map((p) => p.screen.state!.me!.movement),
    [-1, 0, 1],
  );
  assert.equal(host.screen.state!.ranks[0].name, "Player 1");
});

// Phases in which a screen has heard anything about the meme.
function heard(screen: { log: State[] }) {
  const told = screen.log.filter((state) =>
    /Told you so|images\/meme/.test(JSON.stringify(state)),
  );
  return [...new Set(told.map(({ phase }) => phase))];
}

test("a meme reaches only the shared screen, and only once the answer is out", async () => {
  const meme = {
    image: "/images/meme",
    text: "Told you so",
    motion: "pop" as const,
  };
  const { device, reports } = room([{ ...item(2), meme }], {
    photos: { present: (question) => question, clear() {} },
  });
  const host = device(true);
  const { pin } = host.send("start", { id: "rules" });
  const phone = device();
  const { token } = phone.send("join", { pin, name: "Ari" });
  const next = () =>
    host.send("next", { pin, ...position(host.screen.state!) });
  const visit = (asHost: boolean) => {
    const visitor = device(asHost);
    if (asHost) visitor.send("resume", { pin });
    else visitor.send("join", { pin, token });
    return heard(visitor.screen);
  };
  next();
  assert.equal(host.screen.state!.phase, "loading");
  assert.ok(!host.screen.state!.pictures!.includes(meme.image));
  next();
  phone.send("vote", { index: 0, answer: [0] });
  assert.deepEqual([visit(true), visit(false)], [[], []]);
  next();
  assert.equal(host.screen.state!.phase, "locked");
  assert.deepEqual([visit(true), visit(false)], [[], []]);
  await untilPhase(() => host.screen.state, "results");
  assert.deepEqual(host.screen.state!.question!.meme, meme);
  assert.deepEqual([visit(true), visit(false)], [["results"], []]);
  next();
  assert.deepEqual(heard(host.screen), ["spotlight", "results"]);
  assert.deepEqual(heard(phone.screen), []);
  assert.deepEqual(reports[0].rounds[0].question, item(2));
});

test("no accepted spelling reaches a phone before the reveal, also after a reconnect", async () => {
  const question: Question = {
    type: "text",
    prompt: "The capital of Sweden?",
    options: [],
    correct: "Stockholm",
    accept: ["Sthlm", "Tukholma"],
    seconds: 20,
  };
  const { device, reports } = room([question]);
  const host = device(true);
  const { pin } = host.send("start", { id: "rules" });
  const phones = ["Ari", "Bo", "Cleo"].map((name) => {
    const phone = device();
    return { ...phone, ...phone.send("join", { pin, name }) };
  });
  const next = () =>
    host.send("next", { pin, ...position(host.screen.state!) });
  next();
  const verdicts = ["sthlm", "Stockholm", "Oslo"].map(
    (answer, i) => phones[i].send("vote", { index: 0, answer }).myCorrect,
  );
  assert.deepEqual(verdicts, [undefined, undefined, undefined]);
  const again = device();
  again.send("join", { pin, token: phones[2].token });
  next();
  await untilPhase(() => host.screen.state, "results");
  for (const { screen } of [host, again, ...phones])
    for (const state of screen.log)
      if (!["spotlight", "results"].includes(state.phase))
        assert.doesNotMatch(JSON.stringify(state), /Stockholm|sthlm|Tukholma/i);
  assert.equal(host.screen.state!.question!.correct, "Stockholm");
  next();
  assert.deepEqual(
    reports[0].rounds[0].results.map((r) => [r.answer, r.points > 0]),
    [
      ["sthlm", true],
      ["Stockholm", true],
      ["Oslo", false],
    ],
  );
});

const expression = "1,5 − 2";
const expressionRounds: [string, Question, Answer][] = [
  ["a typed answer", item(0, "text", expression), expression],
  ["an open answer", item(0, "open", []), expression],
  ["a one-word cloud answer", item(0, "cloud", []), expression],
  [
    "a two-word cloud answer",
    { ...item(0, "cloud", []), words: 2 },
    [expression, "Mint"],
  ],
];

for (const [kind, question, answer] of expressionRounds) {
  test(`${kind} keeps its punctuation on screens and in the report`, async () => {
    const game = party(room([question]), "Ari");
    game.next();
    const reply = game.phones[0].send("vote", { index: 0, answer });
    assert.equal(reply.error, undefined);
    game.next();
    await untilPhase(game.state, "results");
    const onScreen = [game.host, ...game.phones].map(({ screen }) =>
      screen.state?.results?.map(({ answer }) => answer),
    );
    game.next();
    const [round] = game.reports[0].rounds;
    assert.deepEqual(
      { onScreen, inReport: round.results.map(({ answer }) => answer) },
      { onScreen: [[answer], [answer]], inReport: [answer] },
    );
  });
}

const ordering = (): Question => ({
  type: "order",
  prompt: "Smallest to largest",
  options: ["1", "5", "10", "20"].map((text) => ({ text })),
  correct: [0, 1, 2, 3],
  seconds: 20,
});
const shown = (q?: Question) => q!.options.map(({ text }) => text);

test("an ordering question is mixed once for the room, and the right order still scores", async () => {
  for (let game = 0; game < 10; game++) {
    const { device, host, pin, phones, state, next, reports } = party(
      room([ordering()]),
      "Ari",
      "Bo",
    );
    next();
    const order = shown(state().question);
    assert.notDeepEqual(order, ["1", "5", "10", "20"]);
    const again = device();
    again.send("join", { pin, token: phones[1].token });
    for (const { screen } of [host, again, ...phones]) {
      assert.deepEqual(shown(screen.state!.question), order);
      assert.deepEqual(screen.state!.question!.correct, []);
    }
    const right = ["1", "5", "10", "20"].map((text) => order.indexOf(text));
    const top = [0, 1, 2, 3];
    const vote = { index: 0, answer: right };
    assert.equal(phones[0].send("vote", vote).myCorrect, undefined);
    const tapped = again.send("vote", { index: 0, answer: top });
    assert.equal(tapped.myCorrect, undefined);
    next();
    await untilPhase(state, "results");
    next();
    const [{ question, results }] = reports[0].rounds;
    assert.equal(answerText(question, question.correct), "1 → 5 → 10 → 20");
    assert.equal(answerText(question, results[0].answer), "1 → 5 → 10 → 20");
    assert.ok(results[0].points > 0 && !results[1].points);
  }
});

test("a mixed quiz plays to the end with every right answer still right", async () => {
  const questions: Question[] = [
    ordering(),
    ...["single", "multi", "picture", "boolean"].map((type, i) => ({
      ...item(
        i === 3 ? 2 : 4,
        type as Question["type"],
        i === 1 ? [1, 3] : [1],
      ),
      prompt: type,
    })),
    { ...item(4, "popular", []), prompt: "popular" },
    { ...item(4, "poll", []), prompt: "poll" },
    { ...item(0, "text", "Blue"), prompt: "text" },
  ];
  const before = structuredClone(questions);
  const orders = new Set<string>();
  for (let game = 0; game < 12; game++) {
    const { device, reports } = room(questions);
    const host = device(true);
    const { pin } = host.send("start", { id: "rules", mix: true });
    const phone = device();
    phone.send("join", { pin, name: "Ari" });
    const next = () =>
      host.send("next", { pin, ...position(host.screen.state!) });
    for (let index = 0; index < questions.length; index++) {
      next();
      const asked = phone.screen.state!.question!;
      const saved = questions.find(({ prompt }) => prompt === asked.prompt)!;
      // Answers by their words, as a player who knows the quiz would.
      const answer =
        typeof saved.correct === "string"
          ? saved.correct
          : (saved.correct.length ? saved.correct : [2]).map((i) =>
              shown(asked).indexOf(saved.options[i].text),
            );
      const { error } = phone.send("vote", { index, answer });
      assert.equal(error, undefined);
      next();
      await untilPhase(() => host.screen.state, "results");
    }
    next();
    const { rounds, ranks } = reports[0];
    orders.add(rounds.map(({ question }) => question.prompt).join());
    for (const { question, results } of rounds) {
      const saved = questions.find(({ prompt }) => prompt === question.prompt)!;
      if (awardsPoints(saved)) assert.ok(results[0].points, question.prompt);
      if (isScored(saved))
        assert.equal(
          answerText(question, results[0].answer).split(" + ").sort().join(),
          answerText(saved, saved.correct).split(" + ").sort().join(),
        );
      if (saved.type === "boolean")
        assert.deepEqual(question.options, saved.options);
    }
    assert.ok(ranks[0].score > 0);
  }
  assert.ok(orders.size > 6, "the questions change places");
  assert.deepEqual(questions, before, "the saved quiz is never changed");
});

test("a game keeps the order of the quiz unless the host asks to mix it", () => {
  const prompts = Array.from({ length: 12 }, (_, i) => "Question " + i);
  const questions = prompts.map((prompt) => ({ ...item(4), prompt }));
  for (const mix of [undefined, false, "yes", 1]) {
    const { device } = room(questions);
    const host = device(true);
    const { pin } = host.send("start", { id: "rules", mix });
    device().send("join", { pin, name: "Ari" });
    host.send("next", { pin, ...position(host.screen.state!) });
    assert.deepEqual(host.screen.state!.question, {
      ...questions[0],
      correct: [],
    });
  }
});

const steps = (patch: Partial<Question> = {}): Question => ({
  type: "number",
  prompt: "How many steps?",
  options: [],
  correct: "1665",
  closest: true,
  seconds: 20,
  ...patch,
});

test("the closest guesses win when voting closes, and tell nothing before", async () => {
  const game = party(room([item(), steps()]), "Ari", "Bo", "Cleo", "Dani");
  await game.play([0], [0], [1], [0]);
  const before = game.phones.map(({ screen }) => screen.state!.me!.score);
  game.next();
  const vote = (i: number, answer: string) =>
    game.phones[i].send("vote", { index: 1, answer });
  assert.deepEqual(vote(0, "1700"), { myCorrect: undefined });
  assert.deepEqual(vote(1, "1630"), { myCorrect: undefined });
  assert.equal(vote(2, "1e999999").error, "Invalid answer");
  assert.deepEqual(vote(2, "1"), { myCorrect: undefined });
  const again = game.device();
  again.send("join", { pin: game.pin, token: game.phones[0].token });
  game.next();
  for (const { screen } of [game.host, again, ...game.phones])
    for (const state of screen.log.filter(({ index }) => index === 1)) {
      if (["spotlight", "results"].includes(state.phase)) continue;
      assert.deepEqual(state.question!.correct, []);
      assert.equal(state.myCorrect, undefined);
      assert.equal(state.results, undefined);
      // The rule itself is no secret.
      assert.equal(state.question!.closest, true);
    }
  await untilPhase(game.state, "results");
  const gained = game.phones.map(
    ({ screen }, i) => screen.state!.me!.score - before[i],
  );
  assert.deepEqual(gained, [1000, 1000, 0, 0]);
  // Being near is not being right, so streaks stay as they were.
  assert.deepEqual(
    game.phones.map(({ screen }) => screen.state!.me!.streak),
    [1, 1, 0, 1],
  );
  game.next();
  const round = game.reports[0].rounds[1];
  assert.deepEqual(round.question, steps());
  assert.deepEqual(round.results, [
    { answer: "1700", points: 1000, name: "Ari" },
    { answer: "1630", points: 1000, name: "Bo" },
    { answer: "1", points: 0, name: "Cleo" },
  ]);
});

test("one guess wins alone, and no guesses give nobody points", async () => {
  const game = party(room([steps(), steps()]), "Ari", "Bo");
  await game.play("999999", undefined);
  await game.play(undefined, undefined);
  assert.deepEqual(
    game.phones.map(({ screen }) => screen.state!.me!.score),
    [1000, 0],
  );
  assert.deepEqual(game.state().results, []);
});

test("with the same points for everyone, time decides nothing and is not kept", async (t) => {
  const start = Date.now();
  for (const [samePoints, early, late] of [
    [true, 1000, 1000],
    [undefined, 1000, 500],
  ] as const) {
    let now = start;
    t.mock.method(Date, "now", () => now);
    const game = party(room([item()], { quiz: { samePoints } }), "Ari", "Bo");
    assert.equal(!!game.state().samePoints, !!samePoints);
    game.next();
    const vote = { index: 0, answer: [0] };
    assert.equal(game.phones[0].send("vote", vote).myCorrect, undefined);
    now += 20 * 1000 - 1;
    assert.equal(game.phones[1].send("vote", vote).myCorrect, undefined);
    game.next();
    await untilPhase(game.state, "results");
    const results = game.state().results!;
    assert.deepEqual(
      results.map(({ points }) => points),
      [early, late],
    );
    assert.deepEqual(
      results.map(({ elapsedMs }) => elapsedMs),
      samePoints ? [undefined, undefined] : [0, 19999],
    );
    // Streaks do not depend on speed.
    assert.equal(game.phones[1].screen.state!.me!.streak, 1);
    t.mock.restoreAll();
  }
});

const golden = (q: Question): Question => ({ ...q, golden: true });

test("golden rounds count twice in the reveal, the standings and the report", async () => {
  const questions = [item(), item(), item(2, "popular", []), steps()].map(
    (q, i) => (i ? golden(q) : q),
  );
  const game = party(
    room(questions, { quiz: { samePoints: true } }),
    "Ari",
    "Bo",
    "Cleo",
  );
  const gains: number[][] = [];
  let before = [0, 0, 0];
  for (const answers of [
    [[0], [0], [1]],
    [[0], [1], undefined],
    [[1], [1], [0]],
    ["1", "1700", "2"],
  ]) {
    await game.play(...answers);
    const scores = game.phones.map((p) => p.screen.state!.me!.score);
    gains.push(scores.map((score, i) => score - before[i]));
    before = scores;
    const results = game.state().results!;
    for (const [i, { name }] of game.phones.entries())
      assert.equal(
        results.find((r) => r.name === name)?.points ?? 0,
        gains.at(-1)![i],
      );
  }
  assert.deepEqual(gains, [
    [1000, 1000, 0],
    [2000, 0, 0],
    [2000, 2000, 0],
    [0, 2000, 0],
  ]);
  game.next();
  const [report] = game.reports;
  assert.deepEqual(
    report.ranks.map(({ score }) => score),
    [5000, 5000, 0],
  );
});

test("the owl announces a golden question before it can be read or answered", async (t) => {
  // The clock stands still, so that every time can be compared exactly.
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  const timings = { goldenMs: 30, lockedMs: 0, spotlightMs: 0 };
  const photos = { present: (q: Question) => q, clear() {} };
  const pictures = { ...golden(item()), prompt: "The secret prompt" };
  const game = party(room([pictures], { timings, photos }), "Ari");
  const [ari] = game.phones;
  game.next();
  assert.equal(game.state().phase, "loading");
  game.next();
  // Pictures come first, so that the timer starts right after the announcement.
  for (const { screen } of [game.host, ari]) {
    assert.equal(screen.state!.phase, "golden");
    assert.equal(screen.state!.question, undefined);
  }
  const heard = JSON.stringify([game.host.screen.log, ari.screen.log]);
  assert.doesNotMatch(heard, /secret prompt/);
  assert.match(game.control("next").error!, /Wait/);
  assert.ok(ari.send("vote", { index: 0, answer: [0] }).error);
  const again = game.device();
  again.send("join", { pin: game.pin, token: ari.token });
  assert.equal(again.screen.state!.phase, "golden");
  await untilPhaseEnds(game.state, "golden");
  const { phase, question, deadline } = game.state();
  assert.equal(phase, "question");
  assert.equal(question!.golden, true);
  assert.equal(deadline - now, 20_000, "the announcement takes no time");
  assert.equal(ari.send("vote", { index: 0, answer: [0] }).myCorrect, undefined);
  assert.equal(game.control("end").error, undefined);
});

test("ending during the announcement stops the game for good", async () => {
  const timings = { goldenMs: 5, lockedMs: 0, spotlightMs: 0 };
  const same = room([golden(item())], { timings });
  const game = party(same, "Ari");
  game.next();
  assert.equal(game.state().phase, "golden");
  assert.equal(game.control("end").error, undefined);
  const { length } = game.host.screen.events;
  // The timer of a later game runs out after that of the first one.
  const later = party(same, "Bo");
  later.next();
  await untilPhase(later.state, "question");
  assert.equal(game.host.screen.events.length, length);
});

// Everything that tells more than the player's own points of a round.
function standingsHeard(screen: { events: [string, any][] }) {
  const told: string[] = [];
  for (const [event, message] of screen.events) {
    if (!message || message.phase === "finished") continue;
    const { ranks = [], me, previousOrder, results = [] } = message;
    if (ranks.some((rank: Rank) => rank.score || "movement" in rank))
      told.push(event + " scores");
    if (previousOrder) told.push(event + " old order");
    if (me && (me.score || "movement" in me)) told.push(event + " own total");
    const others = results.filter((r: Result) => r.name !== me?.name);
    if (me && others.some((r: Result) => r.name || r.points > 1))
      told.push(event + " points of others");
  }
  return [...new Set(told)];
}

test("secret standings reach no screen before the podium, however it connects", async () => {
  const names = ["Ari", "Bo", "Cleo"];
  const questions = [item(), item(2, "popular", []), item(), steps()];
  const quiz = { secret: true, samePoints: true };
  const game = party(room(questions, { quiz }), ...names);
  const cohost = game.device(true);
  cohost.send("resume", { pin: game.pin });
  const extra = [cohost];
  const visit = (body: object) => {
    const phone = game.device();
    const reply = phone.send("join", { pin: game.pin, ...body });
    assert.equal(reply.error, undefined);
    extra.push(phone);
    return phone;
  };
  const rounds = [
    [[1], [0], [0]],
    [[1], [0], [0]],
    [[0], [1], [0]],
    ["1", "1665", "2"],
  ];
  for (const [i, answers] of rounds.entries()) {
    await game.play(...answers);
    const again = visit({ token: game.phones[1].token });
    visit({ name: "Late " + i });
    const { screen } = game.phones[1];
    await until(() => screen.state!.ranks.length === 4 + i);
    for (const { state } of [screen, again.screen]) {
      assert.equal(state!.secret, true);
      assert.equal(state!.ranks.length, 4 + i);
      // The player's own points for the round, and who answered how.
      const mine = state!.results!.find(({ name }) => name === "Bo")!;
      assert.equal(mine.points, [1000, 1000, 0, 1000][i]);
      assert.equal(state!.results!.length, 3);
      const right = state!.results!.filter(({ points }) => points > 0);
      assert.equal(right.length, [2, 2, 2, 1][i]);
    }
    // The names come in the order in which people joined, not by score.
    assert.deepEqual(
      game
        .state()
        .ranks.slice(0, 3)
        .map(({ name }) => name),
      names,
    );
  }
  for (const { screen } of [game.host, ...game.phones, ...extra])
    assert.deepEqual(standingsHeard(screen), []);
  revealsEverything(game, cohost);
});

function revealsEverything(
  game: ReturnType<typeof party>,
  cohost: ReturnType<typeof game.device>,
) {
  game.next();
  for (const { screen } of [game.host, cohost, game.phones[0]]) {
    const { ranks, secret } = screen.state!;
    assert.ok(!secret);
    assert.deepEqual(
      ranks.slice(0, 3).map(({ name, score }) => [name, score]),
      [
        ["Bo", 3000],
        ["Cleo", 3000],
        ["Ari", 1000],
      ],
    );
  }
  assert.equal(game.phones[1].screen.state!.me!.score, 3000);
  assert.equal(game.reports[0].ranks[0].score, 3000);
}

test("the order of the other votes gives no player away when the standings are secret", async () => {
  const quiz = { secret: true };
  const game = party(room([item()], { quiz }), "Ari", "Bo", "Cleo", "Dani");
  await game.play([3], [2], [1], [0]);
  const { results } = game.phones[2].screen.state!;
  assert.deepEqual(results![0].name, "Cleo");
  assert.deepEqual(results!.slice(1), [
    { answer: [0], points: 1 },
    { answer: [2], points: 0 },
    { answer: [3], points: 0 },
  ]);
});

test("open standings are sent as before", async () => {
  const game = party(room([item(), item()]), "Ari", "Bo");
  await game.play([1], [0]);
  await game.play([1], [0]);
  const state = game.phones[0].screen.state!;
  assert.ok(!state.secret);
  assert.deepEqual(
    state.ranks.map(({ name }) => name),
    ["Bo", "Ari"],
  );
  assert.deepEqual(state.previousOrder, ["Bo", "Ari"]);
  assert.equal(state.results![1].name, "Bo");
  assert.ok(state.ranks[0].score > 1000);
});

test("ending a secret evening early reveals the standings too", async () => {
  const game = party(room([item(), item()], { quiz: { secret: true } }), "Ari");
  await game.play([0]);
  assert.equal(game.control("podium").error, undefined);
  assert.ok(game.phones[0].screen.state!.ranks[0].score >= 500);
});

test("the quiz decides about music, and its title is on every screen and the report", async () => {
  for (const music of [true, false]) {
    const tune = music ? ("moon" as const) : undefined;
    const quiz = { title: "Friday trivia", music, tune };
    const game = party(room([item()], { quiz }), "Ari");
    assert.equal(game.state().music, music);
    assert.equal(game.state().tune, music ? "moon" : undefined);
    await game.play([0]);
    assert.equal(game.phones[0].screen.state!.title, "Friday trivia");
    game.next();
    assert.equal(game.reports[0].title, "Friday trivia");
    assert.ok(Date.now() - Date.parse(game.reports[0].date) < 60_000);
  }
});

test("a nickname has at most 24 characters", () => {
  const { device } = room();
  const { pin } = device(true).send("start", { id: "rules" });
  const join = (name: string) => device().send("join", { pin, name });
  assert.equal(join("a".repeat(24)).error, undefined);
  assert.match(join("b".repeat(25)).error!, /1 to 24 characters/);
  // Spaces around it do not count.
  assert.equal(join(" " + "c".repeat(24) + " ").error, undefined);
});

test("100 phones cheer in bounded batches only for hosts between questions", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { phones, host, state, next, control, pin } = party(
    room(),
    ...Array.from({ length: 100 }, (_, i) => "Fan " + i),
  );
  const batches = () =>
    host.screen.events
      .filter(([event]) => event === "cheers")
      .map(([, data]) => data);
  const tap = (i: number, kind = 0) =>
    phones[i].tell("cheer", { pin, ...position(state()), kind });
  const tick = (ms: number) => t.mock.timers.tick(ms);
  next();
  const deadline = state().deadline;
  tap(0);
  tick(300);
  assert.equal(state().deadline, deadline);
  assert.deepEqual(batches(), []);
  assert.equal(
    phones[0].send("vote", { index: 0, answer: [0] }).error,
    undefined,
  );
  next();
  tick(0);
  assert.equal(state().phase, "results");
  tap(0, 8);
  for (let i = 0; i < 100; i++) for (let j = 0; j < 20; j++) tap(i, i % 3);
  tick(249);
  assert.deepEqual(batches(), []);
  tick(1);
  assert.deepEqual(batches(), [[34, 33, 33]]);
  assert.ok(
    phones.every((p) => !p.screen.events.some(([event]) => event === "cheers")),
  );
  tap(0);
  tick(249);
  tap(0);
  tick(1);
  tap(0, 1);
  tick(250);
  assert.deepEqual(batches(), [
    [34, 33, 33],
    [0, 1, 0],
  ]);
  tap(2);
  assert.deepEqual(control("allowCheers", { enabled: false }), {});
  assert.equal(phones[0].screen.state!.cheersOff, true);
  next();
  assert.equal(state().phase, "finished");
  tick(500);
  tap(0);
  tick(250);
  assert.equal(batches().length, 2);
  control("allowCheers", { enabled: true });
  tap(0, 2);
  tick(250);
  assert.deepEqual(batches().at(-1), [0, 0, 1]);
});

test("an animal follows its player through the game, a reconnect and the report", async () => {
  const set = room([item(2, "single", [0]), item(2, "anonymous", [])], {
    quiz: { secret: true },
  });
  const game = party(set, "Ari");
  const [ari] = game.phones;
  const shown = () =>
    game.state().ranks.map(({ name, animal }) => [name, animal]);
  const bo = set.device();
  const { token } = bo.send("join", {
    pin: game.pin,
    name: "Bo",
    animal: "bat",
  });
  // Pages from before animals send none, and nobody can make up one.
  for (const animal of ["unicorn", "constructor", 7, { fox: 1 }, null]) {
    const name = "Guest " + JSON.stringify(animal);
    const reply = set.device().send("join", { pin: game.pin, name, animal });
    assert.equal(reply.error, undefined);
  }
  await until(() => game.state().ranks.length === 7);
  assert.deepEqual(shown().slice(0, 2), [
    ["Ari", undefined],
    ["Bo", "bat"],
  ]);
  assert.ok(shown().every(([name, animal]) => name === "Bo" || !animal));
  bo.drop();
  const back = set.device();
  back.send("join", { pin: game.pin, token, animal: "fox" });
  assert.equal(back.screen.state!.me!.animal, "bat", "the first choice stays");
  await game.play([0]);
  assert.equal(back.screen.state!.me!.animal, "bat");
  assert.deepEqual(
    ari.screen.state!.ranks.find(({ name }) => name === "Bo"),
    { name: "Bo", score: 0, animal: "bat" },
  );
  game.next();
  await untilPhase(game.state, "question");
  back.send("vote", { index: 1, answer: [1] });
  game.next();
  await untilPhase(game.state, "results");
  // An animal beside an anonymous vote would give its player away.
  assert.doesNotMatch(JSON.stringify(game.state().results), /bat|Bo/);
  game.next();
  const [{ ranks }] = game.reports;
  assert.equal(ranks.find(({ name }) => name === "Bo")!.animal, "bat");
  assert.ok(!("animal" in ranks.find(({ name }) => name === "Ari")!));
});

test("the cover is on the shared screen in the lobby, and nowhere else", async () => {
  const published: string[] = [];
  const photos = {
    present: (question: Question) => question,
    publish: (image?: string) => {
      if (image) published.push(image);
      return image && "/photos/cover";
    },
    clear() {},
  };
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const question = { ...blank("single"), prompt: "Which?" };
  const set = room([question], { photos, quiz: { image } });
  const game = party(set, "Ari");
  const [ari] = game.phones;
  await until(() => game.state().ranks.length === 1);
  assert.equal(game.state().cover, "/photos/cover");
  assert.equal(ari.screen.state!.cover, undefined, "phones save their data");
  game.next();
  await untilPhase(game.state, "question");
  assert.equal(game.state().cover, undefined);
  assert.deepEqual(published, [image], "one address for the whole lobby");
  assert.doesNotMatch(JSON.stringify(game.state()), /base64/);
});

test("a lobby without a cover, or with one that cannot be read, opens as before", () => {
  const broken = {
    present: (question: Question) => question,
    publish: (image?: string) => {
      if (image) throw Error("unreadable");
      return undefined;
    },
    clear() {},
  };
  for (const image of [undefined, "data:image/png;base64,broken"]) {
    const quiz = { image };
    const set = room([item(2, "single", [0])], { photos: broken, quiz });
    const { state } = party(set);
    assert.equal(state().phase, "lobby");
    assert.equal(state().cover, undefined);
  }
});
const wishes = { ...blank("open"), prompt: "What would you bring?" };

test("without names, nobody can tell who wrote an open answer", async () => {
  const names = Array.from({ length: 12 }, (_, i) => "Player " + i);
  const game = party(room([wishes]), ...names);
  await game.play(...names.map((_, i) => "Wish " + i));
  const screens = [game.host, ...game.phones].map(({ screen }) => screen);
  for (const { log } of screens)
    for (const { results } of log)
      assert.doesNotMatch(JSON.stringify(results ?? []), /Player|elapsed/);
  const told = game.state().results!.map(({ answer }) => answer);
  const inOrder = names.map((_, i) => "Wish " + i);
  assert.deepEqual([...told].sort(), [...inOrder].sort());
  assert.notDeepEqual(told, inOrder, "the order would give them away");
  game.next();
  const [{ rounds, ranks }] = game.reports;
  assert.doesNotMatch(JSON.stringify(rounds), /Player/);
  assert.ok(ranks.every(({ score }) => score === 0));
});

test("open answers with names carry them, but not to phones in a secret game", async () => {
  for (const secret of [undefined, true]) {
    const quiz = { secret };
    const set = room([{ ...wishes, named: true }], { quiz });
    const game = party(set, "Ari", "Bo", "Cleo");
    const replies = await game.play("A knife", "x".repeat(181));
    assert.deepEqual(
      replies.map(({ error } = {}) => error),
      [undefined, "Invalid answer"],
    );
    const seen = (state: State) =>
      state.results!.map(({ name, answer }) => [name, answer]);
    assert.deepEqual(seen(game.state()), [["Ari", "A knife"]]);
    const [ari, , cleo] = game.phones.map(({ screen }) => screen.state!);
    assert.deepEqual(seen(ari), [["Ari", "A knife"]]);
    assert.deepEqual(seen(cleo), [[secret ? undefined : "Ari", "A knife"]]);
  }
});

test("a host hides an open answer everywhere and brings it back", async () => {
  const game = party(room([wishes]), "Ari", "Bo");
  const rude = "İ".repeat(180);
  await game.play(rude, "A knife");
  const count = () =>
    [game.host, ...game.phones].map(
      ({ screen }) => screen.state!.results!.length,
    );
  const word = readAs(rude);
  assert.ok(word.length > 180, "comparing makes some letters two");
  assert.ok(game.phones[0].send("moderate", { pin: game.pin, word }).error);
  assert.equal(game.control("moderate", { word }).error, undefined);
  await until(() => count().every((n) => n === 1));
  assert.equal(game.control("moderate", { word: null }).error, undefined);
  await until(() => count().every((n) => n === 2));
});

test("wide speed uses server receipt, rejects retries and keeps the deadline", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const game = party(
    room([item()], { quiz: { speedMode: "wide" } }),
    "Ari",
    "Bo",
  );
  assert.equal(game.state().speedMode, "wide");
  game.next();
  now += 10_000;
  const vote = { index: 0, answer: [0] };
  assert.equal(game.phones[0].send("vote", vote).myCorrect, undefined);
  assert.match(game.phones[0].send("vote", vote).error ?? "", /Already voted/);
  now += 10_000;
  assert.match(game.phones[1].send("vote", vote).error ?? "", /closed/i);
  game.next();
  await untilPhase(game.state, "results");
  assert.equal(game.state().results![0].points, 501);
});
