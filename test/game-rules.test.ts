import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { Server } from "socket.io";
import { games } from "../src/game.ts";
import type { Question, Report, State } from "../src/types.ts";
import { item } from "./question.ts";

type Reply = {
  error?: string;
  pin?: string;
  token?: string;
  myCorrect?: boolean;
};
type Handler = (body: object, ack: (reply: Reply) => void) => void;

// Plays against the game rules directly, without a server or a network.
function room(
  questions: Question[] = [item()],
  photos?: Parameters<typeof games>[3],
) {
  const quiz = { id: "rules", title: "Rules", theme: "#005050", music: false };
  const reports: Report[] = [];
  let connect: (socket: object) => void = () => {};
  const io = {
    httpServer: { once() {} },
    on: (_event: string, run: typeof connect) => (connect = run),
  };
  games(
    io as unknown as Server,
    () => ({ ...quiz, questions }),
    (report) => reports.push(report),
    photos,
    { lockedMs: 0, spotlightMs: 0 },
  );
  function device(host = false) {
    const handlers = new Map<string, Handler>();
    const screen: { state?: State; log: State[] } = { log: [] };
    connect({
      id: String(Math.random()),
      data: { host },
      on: (event: string, run: Handler) => handlers.set(event, run),
      emit: (event: string, state: State) => {
        if (event !== "state") return;
        screen.state = state;
        screen.log.push(state);
      },
    });
    function send(event: string, body: object) {
      let reply: Reply = {};
      handlers.get(event)!(body, (ack) => (reply = ack));
      return reply;
    }
    return { screen, send };
  }
  return { device, reports };
}

const position = ({ index, phase }: State) => ({ index, phase });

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
  const results = async () => {
    while (host.screen.state!.phase !== "results") await delay(1);
  };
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
  ]) {
    const { device } = room();
    const { pin } = device(true).send("start", { id: "rules" });
    assert.ok(device().send("join", { pin, name: first }).token);
    const reply = device().send("join", { pin, name: second });
    assert.match(reply.error ?? "", /taken/, second);
  }
});

test("the order of anonymous votes does not follow the order of the players", async () => {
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
    while (host.screen.state!.phase !== "results") await delay(1);
  }
  next();
  const orders = reports[0].rounds.map(({ results }) =>
    results.map((r) => Number((r.answer as number[])[0])),
  );
  for (const order of orders)
    assert.deepEqual([...order].sort(), [...votes].sort(), "every vote counts");
  // Twenty untouched shuffles in a row are practically impossible.
  assert.ok(orders.some((order) => order.join() !== votes.join()));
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
    while (host.screen.state!.phase !== "results") await delay(1);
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
    present: (question) => question,
    clear() {},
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
  while (host.screen.state!.phase !== "results") await delay(1);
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
  assert.deepEqual(verdicts, [true, true, false]);
  const again = device();
  again.send("join", { pin, token: phones[2].token });
  next();
  while (host.screen.state!.phase !== "results") await delay(1);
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
