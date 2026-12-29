import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Question, Quiz } from "../src/types.ts";
import { item } from "./question.ts";
import { party, room } from "./room.ts";

// The room agrees that `Bethoven` should count, and a host approves it. On a
// clock that only moves when told to, so that every answer has a known worth.

const text = (patch: Partial<Question> = {}): Question => ({
  type: "text",
  prompt: "Who wrote the ninth symphony?",
  options: [],
  correct: "Beethoven",
  seconds: 20,
  ...patch,
});
const timings = { goldenMs: 10, lockedMs: 10, spotlightMs: 10, allInMs: 1_000 };
type Setup = NonNullable<Parameters<typeof room>[1]>;
type Phone = { send: ReturnType<typeof party>["host"]["send"] };

function evening(
  t: TestContext,
  questions: Question[],
  names: string[],
  options: Setup = {},
) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const game = party(room(questions, { timings, ...options }), ...names);
  const wait = (ms: number) => t.mock.timers.tick(ms);
  const type = (phone: Phone, answer: unknown) =>
    assert.equal(
      phone.send("vote", { index: game.state().index, answer }).error,
      undefined,
    );
  // From the question to the results.
  const reveal = () => {
    game.next();
    wait(10);
    wait(10);
    assert.equal(game.state().phase, "results");
  };
  // Asks the next question and takes everyone's answer five seconds later.
  const round = (...answers: unknown[]) => {
    game.next();
    if (game.state().phase === "golden") wait(10);
    wait(5_000);
    answers.forEach((answer, i) => {
      if (answer !== undefined) type(game.phones[i], answer);
    });
    reveal();
  };
  const approve = (answer: unknown, approved: unknown = true, from?: Phone) =>
    game.control("approve", { answer, approved }, from as typeof game.host);
  const ok = (...args: Parameters<typeof approve>) =>
    assert.equal(approve(...args).error, undefined);
  const scores = () =>
    Object.fromEntries(game.state().ranks.map((r) => [r.name, r.score]));
  const me = (i: number) => game.phones[i].screen.state!.me!;
  return { ...game, wait, type, reveal, round, approve, ok, scores, me };
}

// Everything that a screen shows, apart from the time of the message.
const shown = ({ screen }: ReturnType<typeof party>["host"]) => {
  const { serverTime: _, approved: __, ...state } = screen.state!;
  return JSON.parse(JSON.stringify(state));
};

test("everyone who typed the approved answer gets the points it would have earned", (t) => {
  const game = evening(t, [text()], ["Ari", "Bo", "Cy", "Di", "Eli"]);
  const [ari, bo, cy, di] = game.phones;
  game.next();
  game.wait(4_000);
  game.type(ari, "Bethoven");
  game.wait(4_000);
  game.type(bo, "Beethoven");
  game.wait(8_000);
  game.type(cy, " bethoven ");
  game.type(di, "Mozart");
  game.reveal();
  const wrong = { Bo: 800, Ari: 0, Cy: 0, Di: 0, Eli: 0 };
  assert.deepEqual(game.scores(), wrong);
  assert.equal(game.host.screen.state!.approved, undefined);

  game.ok("BETHOVEN");
  const right = { Ari: 900, Bo: 800, Cy: 600, Di: 0, Eli: 0 };
  assert.deepEqual(game.scores(), right);
  assert.deepEqual(game.host.screen.state!.approved, ["bethoven"]);
  assert.deepEqual(
    game.state().results!.map(({ name, points }) => [name, points]),
    [
      ["Ari", 900],
      ["Bo", 800],
      ["Cy", 600],
      ["Di", 0],
    ],
  );
  // The phones hear of it at once.
  assert.deepEqual(game.me(0), { name: "Ari", score: 900, streak: 1 });
  assert.deepEqual(game.me(3), { name: "Di", score: 0, streak: 0 });
  assert.equal(ari.screen.state!.results![0].points, 900);
  // What the host may still approve is nobody else's business.
  assert.equal(ari.screen.state!.approved, undefined);

  game.next();
  const [report] = game.reports;
  assert.deepEqual(
    report.ranks.map(({ name, score }) => [name, score]),
    Object.entries(right),
  );
  assert.deepEqual(report.rounds[0].question.accept, ["bethoven"]);
  assert.deepEqual(
    report.rounds[0].results.map(({ points, elapsedMs }) => [
      points,
      elapsedMs,
    ]),
    [
      [900, 4_000],
      [800, 8_000],
      [600, 16_000],
      [0, 16_000],
    ],
  );
});

test("undo leaves no trace on any screen or in the report", (t) => {
  const game = evening(t, [text(), text()], ["Ari", "Bo", "Cy"]);
  game.round("Beethoven", "Mozart", "Beethoven");
  game.round("Bethoven", "Beethoven", undefined);
  const screens = [game.host, ...game.phones];
  const before = screens.map(shown);
  game.ok("Bethoven");
  assert.notDeepEqual(screens.map(shown), before);
  game.ok("Bethoven", false);
  assert.deepEqual(screens.map(shown), before);
  assert.equal(game.host.screen.state!.approved, undefined);
  // Any number of times, and in any order with another answer.
  for (let i = 0; i < 3; i++) {
    game.ok("bethoven");
    game.ok("bethoven", false);
  }
  assert.deepEqual(screens.map(shown), before);
  game.next();
  const [{ rounds, ranks }] = game.reports;
  assert.equal("accept" in rounds[1].question, false);
  assert.deepEqual(
    ranks.map(({ name, score }) => [name, score]),
    [
      ["Ari", 875],
      ["Bo", 875],
      ["Cy", 875],
    ],
  );
});

test("one approval and undo cover both uppercase spellings and preserve the report", (t) => {
  const q = text({ correct: "Berlin" });
  const game = evening(t, [q, q], ["Ari", "Bo", "Cy"], {
    quiz: { samePoints: true },
  });
  game.round("Straße", "STRASSE", "Paris");
  game.ok("Straße");
  assert.deepEqual(game.scores(), { Ari: 1000, Bo: 1000, Cy: 0 });
  game.round("Straße", "STRASSE", "Paris");
  game.ok("STRASSE");
  assert.deepEqual(game.scores(), { Ari: 2000, Bo: 2000, Cy: 0 });
  game.ok("Straße", false);
  assert.deepEqual(game.scores(), { Ari: 1000, Bo: 1000, Cy: 0 });
  game.next();
  const [report] = game.reports;
  assert.deepEqual(report.rounds[0].question.accept, ["straße"]);
  assert.equal(report.rounds[1].question.accept, undefined);
  assert.deepEqual(
    report.rounds.map(({ results }) =>
      results.map(({ answer, points }) => [answer, points]),
    ),
    [
      [
        ["Straße", 1000],
        ["STRASSE", 1000],
        ["Paris", 0],
      ],
      [
        ["Straße", 0],
        ["STRASSE", 0],
        ["Paris", 0],
      ],
    ],
  );
  assert.deepEqual(
    report.ranks.map(({ name, score }) => [name, score]),
    [
      ["Ari", 1000],
      ["Bo", 1000],
      ["Cy", 0],
    ],
  );
});

test("places, ties, movement and streaks are counted again, and the next round goes on from there", (t) => {
  const quiz = { samePoints: true };
  const questions = [text(), text(), text()];
  const game = evening(t, questions, ["Ari", "Bo", "Cy"], { quiz });
  const ranks = () =>
    game
      .state()
      .ranks.map(({ name, score, movement, streak }) => [
        name,
        score,
        movement,
        streak,
      ]);
  game.round("Beethoven", "Beethoven", "Mozart");
  game.round("Bethoven", "Beethoven", "Beethoven");
  assert.deepEqual(ranks(), [
    ["Bo", 2000, 0, 2],
    ["Ari", 1000, -1, 0],
    ["Cy", 1000, 1, 1],
  ]);
  game.ok("Bethoven");
  // Ari shares the first place again, and the streak never broke.
  const after = [
    ["Ari", 2000, 0, 2],
    ["Bo", 2000, 0, 2],
    ["Cy", 1000, 0, 1],
  ];
  assert.deepEqual(ranks(), after);
  assert.deepEqual(game.state().previousOrder, ["Ari", "Bo", "Cy"]);
  assert.deepEqual(game.me(0), {
    name: "Ari",
    score: 2000,
    movement: 0,
    streak: 2,
  });
  game.round("Beethoven", "Mozart", "Mozart");
  assert.deepEqual(ranks(), [
    ["Ari", 3000, 0, 3],
    ["Bo", 2000, -1, 0],
    ["Cy", 1000, 0, 0],
  ]);
  // An approval belongs to its own question.
  assert.equal(game.host.screen.state!.approved, undefined);
  assert.equal(game.approve("Bethoven").error, "Nobody gave that answer.");
});

test("a golden question, equal points and no time limit count as they always do", (t) => {
  const play = (question: Question, options: Setup) => {
    const game = evening(t, [question], ["Ari"], options);
    game.round("Bethoven");
    game.ok("Bethoven");
    t.mock.timers.reset();
    return game.scores().Ari;
  };
  assert.equal(play(text(), {}), 875);
  assert.equal(play(text({ golden: true }), {}), 1750);
  assert.equal(play(text(), { quiz: { samePoints: true } }), 1000);
  assert.equal(play(text(), { start: { untimed: true } }), 1000);
});

test("approvals join the spellings of the quiz and never change the quiz", (t) => {
  const quiz: Partial<Quiz> = {};
  const question = text({ accept: ["Ludwig"] });
  const saved = structuredClone(question);
  const game = evening(t, [question], ["Ari", "Bo", "Cy", "Di"], { quiz });
  game.round("Ludwig", "Bethoven", "Van B", "Beethoven");
  game.ok("Bethoven");
  game.ok("Van B");
  assert.deepEqual(game.host.screen.state!.approved, ["bethoven", "van b"]);
  assert.deepEqual(game.scores(), { Ari: 875, Bo: 875, Cy: 875, Di: 875 });
  game.ok("Bethoven", false);
  assert.deepEqual(game.scores(), { Ari: 875, Cy: 875, Di: 875, Bo: 0 });
  game.next();
  assert.deepEqual(game.reports[0].rounds[0].question.accept, [
    "Ludwig",
    "van b",
  ]);
  assert.deepEqual(question, saved);
});

test("only a host approves, and only wrong answers that someone typed", (t) => {
  const game = evening(t, [text({ accept: ["Ludwig"] })], ["Ari", "Bo", "Cy"]);
  game.round("Bethoven", "Beethoven", "Ludwig");
  const before = shown(game.host);
  for (const phone of game.phones)
    for (const approved of [true, false])
      assert.equal(
        game.approve("Bethoven", approved, phone).error,
        "Host only",
      );
  // Another computer that has not opened this game cannot either.
  assert.equal(
    game.approve("Bethoven", true, game.device(true)).error,
    "Host only",
  );
  for (const answer of ["Mozart", "", "Beethoven", "ludwig"])
    assert.equal(game.approve(answer).error, "Nobody gave that answer.");
  for (const [answer, approved] of [
    [undefined, true],
    [["Bethoven"], true],
    [[0], true],
    ["Bethoven", undefined],
    ["Bethoven", "yes"],
    ["Bethoven", 1],
  ])
    assert.equal(
      game.control("approve", { answer, approved }).error,
      "Invalid message",
    );
  // Nothing to take back is not a problem, because another host may be faster.
  game.ok("Bethoven", false);
  game.ok("Beethoven", false);
  assert.deepEqual(shown(game.host), before);
});

test("no other kind of question can be approved", (t) => {
  const number = text({ type: "number", correct: "4" });
  const questions = [
    number,
    { ...number, closest: true },
    { ...item(2), image: undefined },
    { ...item(2, "popular", []), image: undefined },
    text({ type: "cloud", correct: [] }),
  ];
  const game = evening(t, questions, ["Ari"]);
  for (const answer of ["5", "5", [1], [1], "sunny"]) {
    game.round(answer);
    const before = shown(game.host);
    for (const approved of [true, false])
      assert.equal(
        game.approve(String(answer), approved).error,
        "Only typed answers can be approved.",
      );
    assert.deepEqual(shown(game.host), before);
  }
});

test("an answer can be approved from the results until the next step, and not a moment longer", (t) => {
  const game = evening(t, [text(), text()], ["Ari"]);
  const early = () => assert.equal(game.approve("Bethoven").error, wait);
  const wait = "Wait for the results.";
  early();
  game.next();
  game.type(game.phones[0], "Bethoven");
  early();
  game.next();
  assert.equal(game.state().phase, "locked");
  early();
  game.wait(10);
  assert.equal(game.state().phase, "spotlight");
  early();
  game.wait(10);
  const old = { ...game.state() };
  game.next();
  // The other host still looks at the results of the question before.
  const { error } = game.host.send("approve", {
    pin: game.pin,
    index: old.index,
    phase: old.phase,
    answer: "Bethoven",
    approved: true,
  });
  assert.equal(error, "The game has already moved on.");
  game.type(game.phones[0], "Bethoven");
  game.reveal();
  assert.deepEqual(game.scores(), { Ari: 0 });
  game.ok("Bethoven");
  game.next();
  assert.equal(game.state().phase, "finished");
  early();
  assert.equal(game.reports.length, 1);
  assert.equal(game.reports[0].ranks[0].score, 1000);
});

test("two hosts who approve at the same time agree in the end", (t) => {
  const game = evening(t, [text()], ["Ari", "Bo", "Cy"]);
  const second = game.device(true);
  assert.equal(second.send("resume", { pin: game.pin }).error, undefined);
  game.round("Bethoven", "Betoven", "Mozart");
  game.ok("Bethoven");
  game.ok("bethoven", true, second);
  assert.deepEqual(game.scores(), { Ari: 875, Bo: 0, Cy: 0 });
  game.ok("Betoven", true, second);
  assert.deepEqual(game.scores(), { Ari: 875, Bo: 875, Cy: 0 });
  for (const { screen } of [game.host, second])
    assert.deepEqual(screen.state!.approved, ["bethoven", "betoven"]);
  game.ok("Bethoven", false, second);
  game.ok("Bethoven", false);
  assert.deepEqual(game.scores(), { Bo: 875, Ari: 0, Cy: 0 });
  assert.deepEqual(shown(second), shown(game.host));
});

test("a phone that is gone gets its points, and someone who came late gets none", (t) => {
  const game = evening(t, [text(), text()], ["Ari", "Bo"]);
  const [ari] = game.phones;
  game.round("Bethoven", "Beethoven");
  ari.drop();
  const late = game.device();
  late.send("join", { pin: game.pin, name: "Late" });
  game.ok("Bethoven");
  assert.deepEqual(game.scores(), { Ari: 875, Bo: 875, Late: 0 });
  assert.deepEqual(late.screen.state!.me, { name: "Late", score: 0 });
  assert.equal(late.screen.state!.participants, 2);
  const back = game.device();
  back.send("join", { pin: game.pin, token: ari.token });
  assert.deepEqual(back.screen.state!.me, {
    name: "Ari",
    score: 875,
    streak: 1,
  });
  // A host's screen that was reloaded still knows what can be undone.
  const again = game.device(true);
  again.send("resume", { pin: game.pin });
  assert.deepEqual(again.screen.state!.approved, ["bethoven"]);
});

test("secret standings stay secret when an answer is approved", (t) => {
  const quiz = { secret: true };
  const game = evening(t, [text(), text()], ["Ari", "Bo"], { quiz });
  game.round("Bethoven", "Bethoven");
  game.ok("Bethoven");
  for (const [i, { screen }] of game.phones.entries()) {
    const { results, ranks, me, previousOrder } = screen.state!;
    const name = ["Ari", "Bo"][i];
    assert.deepEqual(me, { name, score: 0, streak: 1 });
    assert.deepEqual(results, [
      { answer: "Bethoven", points: 875, name, elapsedMs: 5_000 },
      { answer: "Bethoven", points: 1 },
    ]);
    assert.ok(ranks.every(({ score }) => !score));
    assert.equal(previousOrder, undefined);
  }
  assert.deepEqual(game.scores(), { Ari: 0, Bo: 0 });
  game.round();
  game.next();
  assert.deepEqual(game.scores(), { Ari: 875, Bo: 875 });
});

test("a game that moves on by itself leaves time to see the new standings", (t) => {
  const game = evening(t, [text(), text()], ["Ari"]);
  assert.equal(game.control("pace", { seconds: 10 }).error, undefined);
  game.round("Bethoven");
  game.wait(9_000);
  game.ok("Bethoven");
  assert.equal(game.state().deadline - Date.now(), 10_000);
  game.wait(9_999);
  assert.equal(game.state().phase, "results");
  game.ok("Bethoven", false);
  // While it is paused, it stays paused.
  game.control("pause", { paused: true });
  game.ok("Bethoven");
  assert.equal(game.state().paused, true);
  assert.equal(game.state().deadline, 0);
  game.wait(600_000);
  assert.equal(game.state().phase, "results");
  game.control("pause", { paused: false });
  game.wait(10_000);
  assert.deepEqual([game.state().phase, game.state().index], ["question", 1]);
});

test("a report that could not be saved gets the approval on the next try", (t) => {
  let full = true;
  const save = () => {
    if (full) return { status: "not-written" } as const;
  };
  const game = evening(t, [text()], ["Ari"], { save });
  game.round("Bethoven");
  assert.match(game.control("next").error!, /disk space/);
  game.ok("Bethoven");
  full = false;
  game.next();
  assert.deepEqual(game.reports[0].ranks, [
    { name: "Ari", score: 875, streak: 1 },
  ]);
});

test("ending the evening early keeps what was approved", (t) => {
  const game = evening(t, [text(), text()], ["Ari"]);
  game.round("Bethoven");
  game.ok("Bethoven");
  assert.equal(game.control("podium").error, undefined);
  assert.equal(game.reports[0].ranks[0].score, 875);
  assert.equal(game.reports[0].rounds.length, 1);
});

test("a meme stays on the shared screen and out of the report after an approval", (t) => {
  const meme = {
    image: "/images/friend",
    text: "Da da da dum",
    motion: "pop" as const,
  };
  const game = evening(t, [text({ meme })], ["Ari"]);
  game.round("Bethoven");
  game.ok("Bethoven");
  assert.deepEqual(game.state().question!.meme, meme);
  assert.equal(game.phones[0].screen.state!.question!.meme, undefined);
  game.next();
  assert.equal("meme" in game.reports[0].rounds[0].question, false);
});

for (const secret of [true, false])
  test("hosts moderate a cloud across reconnects, secret=" + secret, (t) => {
    const game = evening(
      t,
      [text({ type: "cloud", correct: [] })],
      ["Ari", "Bo", "Cy"],
      { quiz: { secret } },
    );
    const [ari, bo] = game.phones;
    const other = game.device(true);
    const pin = game.pin;
    other.send("resume", { pin });
    game.round("Mint", "mint", "Tea");
    const hide = { word: "mint" };
    assert.equal(game.control("moderate", hide, bo).error, "Host only");
    assert.ok(game.control("moderate", {}).error);
    assert.ok(game.control("moderate", { word: "unknown" }).error);
    assert.equal(game.control("moderate", hide, other).error, undefined);
    ari.drop();
    const back = game.device();
    back.send("join", { pin, token: ari.token });
    for (const view of [game.host, other, bo, back]) {
      assert.deepEqual(
        view.screen.state!.results?.map((r) => r.answer),
        ["Tea"],
      );
      assert.doesNotMatch(JSON.stringify(view.screen.state), /mint/i);
    }
    assert.equal(
      game.control("moderate", { word: null }, bo).error,
      "Host only",
    );
    assert.equal(game.control("moderate", { word: null }).error, undefined);
    assert.equal(back.screen.state!.results?.length, 3);
    assert.equal(game.control("moderate", hide).error, undefined);
    game.next();
    assert.deepEqual(
      game.reports[0].rounds[0].results.map((r) => [r.answer, !!r.hidden]),
      [
        ["Mint", true],
        ["mint", true],
        ["Tea", false],
      ],
    );
  });

// What Ari answers, and how many answers are left on the screens after a host
// hides each word in turn. Bo answers "mint" and Cy "Tea".
const hideable: [Partial<Question>, unknown, Record<string, number>][] = [
  [{ type: "cloud" }, "Mint", { mint: 1, tea: 0 }],
  [{ type: "open" }, "Mint", { mint: 1, tea: 0 }],
  [{ type: "open", named: true }, "Mint", { mint: 1, tea: 0 }],
  [
    { type: "cloud", words: 3 },
    ["Mint", "Lime", "Fig"],
    { mint: 2, lime: 2, fig: 1, tea: 0 },
  ],
];
for (const [kind, answer, left] of hideable)
  for (const secret of [true, false])
    test(`hiding answers takes nobody out of the round, ${JSON.stringify({ ...kind, secret })}`, (t) => {
      const names = ["Ari", "Bo", "Cy", "Dee"];
      const question = text({ ...kind, correct: [] });
      const game = evening(t, [question], names, { quiz: { secret } });
      const { pin, host, phones } = game;
      const join = (who: object) => {
        const phone = game.device();
        assert.equal(phone.send("join", { pin, ...who }).error, undefined);
        return phone;
      };
      // Dee answers nothing, and Late was not there to answer.
      game.round(answer, "mint", "Tea");
      const late = join({ name: "Late" });
      game.wait(50);
      for (const [word, shown] of [...Object.entries(left), [null, 3]]) {
        assert.equal(game.control("moderate", { word }).error, undefined);
        const back = join({ token: phones[0].token });
        for (const { screen } of [host, ...phones, late, back]) {
          const { results, count, participants, ranks } = screen.state!;
          assert.equal(results!.length, shown);
          assert.deepEqual([count, participants, ranks.length], [3, 4, 5]);
        }
      }
    });

test("a reconnect sees exactly its own regraded vote among duplicate answers", (t) => {
  const game = evening(t, [text()], ["Ari", "Bo", "Cy"], {
    quiz: { secret: true },
  });
  const [ari, bo, cy] = game.phones;
  game.next();
  game.wait(4_000);
  game.type(ari, "Bethoven");
  game.wait(4_000);
  game.type(bo, "Bethoven");
  game.reveal();
  bo.drop();
  game.ok("Bethoven");

  const back = game.device();
  assert.equal(
    back.send("join", { pin: game.pin, token: bo.token }).error,
    undefined,
  );
  const answer = "Bethoven";
  const ownAri = { name: "Ari", answer, points: 900, elapsedMs: 4_000 };
  const ownBo = { name: "Bo", answer, points: 800, elapsedMs: 8_000 };
  const anonymous = { answer, points: 1 };
  assert.deepEqual(back.screen.state!.results, [ownBo, anonymous]);
  assert.deepEqual(ari.screen.state!.results, [ownAri, anonymous]);
  assert.deepEqual(cy.screen.state!.results, [anonymous, anonymous]);
  assert.deepEqual(game.state().results, [ownAri, ownBo]);
  assert.equal(back.screen.state!.voted, true);
  assert.equal(cy.screen.state!.voted, false);

  game.ok("Bethoven", false);
  assert.deepEqual(back.screen.state!.results, [
    { ...ownBo, points: 0 },
    { ...anonymous, points: 0 },
  ]);
  game.ok("Bethoven");
  game.next();
  const [report] = game.reports;
  assert.deepEqual(report.rounds, [
    {
      question: { ...text(), accept: ["bethoven"] },
      participants: 3,
      results: [ownAri, ownBo],
    },
  ]);
  assert.deepEqual(
    report.ranks.map(({ score }) => score),
    [900, 800, 0],
  );
  assert.deepEqual(
    [back.screen.state!.voted, back.screen.state!.count],
    [true, 2],
  );
});

test("anonymous votes keep their multiplicity and contain only public fields", (t) => {
  const question = { ...item(3, "anonymous", []), image: undefined };
  const game = evening(t, [question], ["Ari", "Bo", "Cy", "Dee"], {
    quiz: { secret: true },
  });
  game.round([2], [0], [2]);
  const voteA = { answer: [2], points: 0 };
  const voteB = { answer: [0], points: 0 };
  const [ari, bo, cy, dee] = game.phones;
  ari.drop();
  const back = game.device();
  assert.equal(
    back.send("join", { pin: game.pin, token: ari.token }).error,
    undefined,
  );
  for (const phone of [back, cy])
    assert.deepEqual(phone.screen.state!.results, [voteA, voteB, voteA]);
  for (const phone of [bo, dee])
    assert.deepEqual(phone.screen.state!.results, [voteB, voteA, voteA]);
  assert.deepEqual(
    [back.screen.state!.voted, dee.screen.state!.voted],
    [true, false],
  );
  const publicVotes = game.state().results!;
  assert.deepEqual(
    publicVotes.toSorted((a, b) => Number(a.answer) - Number(b.answer)),
    [voteB, voteA, voteA],
  );
  game.next();
  assert.deepEqual(game.reports[0].rounds, [
    { question, participants: 4, results: publicVotes },
  ]);
});

test("wide speed approval and undo use the original response time", (t) => {
  const game = evening(t, [text()], ["Ari", "Bo"], { quiz: { speedMode: "wide" } });
  game.next();
  game.wait(10_000);
  game.type(game.phones[0], "Bethoven");
  game.type(game.phones[1], "Beethoven");
  game.reveal();
  assert.deepEqual(game.scores(), { Bo: 501, Ari: 0 });
  game.ok("Bethoven");
  assert.deepEqual(game.scores(), { Ari: 501, Bo: 501 });
  game.ok("Bethoven", false);
  assert.deepEqual(game.scores(), { Bo: 501, Ari: 0 });
});
