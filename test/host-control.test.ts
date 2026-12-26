import test from "node:test";
import assert from "node:assert/strict";
import { item } from "./question.ts";
import { party, room, until } from "./room.ts";

// What a host can do beside asking the next question.

const right = [0];
const wrong = [1];

test("skipping first, middle and last questions discards votes and keeps streaks", async () => {
  const games = Array.from({ length: 5 }, (_, i) => ({
    ...item(),
    prompt: "Question " + i,
  }));
  const game = party(room(games, { quiz: { samePoints: true } }), "Ari", "Bo");
  game.next();
  assert.equal(game.control("skip").error, undefined);
  assert.equal(game.state().index, 1);
  game.phones[0].send("vote", { answer: right, index: 1 });
  game.next();
  await until(() => game.state().phase === "results");
  game.next();
  const before = structuredClone(game.state().ranks);
  game.phones[0].send("vote", { answer: right, index: 2 });
  assert.equal(game.control("skip").error, undefined);
  assert.equal(game.state().index, 3);
  assert.deepEqual(game.state().ranks, before);
  assert.equal(
    game.control("skip", { index: 2 }).error,
    "The game has already moved on.",
  );
  game.phones[0].send("vote", { answer: right, index: 3 });
  game.next();
  await until(() => game.state().phase === "results");
  game.next();
  game.phones[0].send("vote", { answer: right, index: 4 });
  assert.equal(game.control("skip").error, undefined);
  assert.equal(game.state().phase, "finished");
  const [report] = game.reports;
  assert.deepEqual(
    report.rounds.map((r) => [r.question.prompt, r.skipped, r.results.length]),
    [
      ["Question 0", true, 0],
      ["Question 1", undefined, 1],
      ["Question 2", true, 0],
      ["Question 3", undefined, 1],
      ["Question 4", true, 0],
    ],
  );
  assert.equal(report.ranks[0].score, 2000);
  assert.equal(report.ranks[0].streak, 2);
});

test("a skipped final question stays skipped if saving fails", () => {
  let diskFull = true;
  const game = party(
    room([item()], {
      save: () => {
        if (diskFull) throw Error("full");
      },
    }),
    "Ari",
  );
  game.next();
  game.phones[0].send("vote", { answer: right, index: 0 });
  assert.match(game.control("skip").error ?? "", /Could not save report/);
  assert.equal(game.state().phase, "results");
  assert.equal(game.state().question, undefined);
  assert.equal(game.state().count, 0);
  diskFull = false;
  game.next();
  assert.equal(game.reports[0].rounds[0].skipped, true);
  assert.equal(game.reports[0].ranks[0].score, 0);
});

test("a stale skip cannot undo an untimed question that locked first", async () => {
  const game = party(
    room([item()], {
      start: { untimed: true },
      timings: { allInMs: 0, lockedMs: 0, spotlightMs: 0 },
    }),
    "Ari",
  );
  game.next();
  game.phones[0].send("vote", { answer: right, index: 0 });
  await until(() => game.state().phase === "results");
  assert.equal(
    game.control("skip", { phase: "question" }).error,
    "The game has already moved on.",
  );
  game.next();
  assert.equal(game.reports[0].rounds[0].skipped, undefined);
  assert.equal(game.reports[0].ranks[0].score, 1000);
});

test("ending after round 1 of 3 shows the podium and saves what was played", async () => {
  const game = party(room([item(), item(), item()]), "Ari", "Bo");
  await game.play(right, wrong);
  assert.equal(game.control("podium").error, undefined);
  for (const { screen } of [game.host, ...game.phones]) {
    assert.equal(screen.state!.phase, "finished");
    assert.deepEqual(
      screen.state!.ranks.map(({ name, score }) => [name, score > 0]),
      [
        ["Ari", true],
        ["Bo", false],
      ],
    );
  }
  const [report] = game.reports;
  assert.equal(game.reports.length, 1);
  assert.equal(report.rounds.length, 1);
  assert.equal(report.rounds[0].results.length, 2);
  assert.equal(report.ranks[0].score, report.rounds[0].results[0].points);
  assert.match(game.control("next").error!, /Game over/);
  assert.equal(game.control("end").error, undefined);
});

test("ending in the middle or on the last question saves exactly the rounds so far", async () => {
  for (const played of [2, 3]) {
    const game = party(room([item(), item(), item()]), "Ari");
    for (let i = 0; i < played; i++) await game.play(right);
    assert.equal(game.control("podium").error, undefined);
    assert.deepEqual(
      game.reports.map(({ rounds }) => rounds.length),
      [played],
    );
  }
});

test("a podium needs results: not in the lobby, during a question or in the reveal", async () => {
  const slow = { lockedMs: 10_000, spotlightMs: 10_000 };
  const game = party(room([item(), item()], { timings: slow }), "Ari");
  for (const phase of ["lobby", "question", "locked"]) {
    assert.equal(game.state().phase, phase);
    assert.ok(game.control("podium").error, phase);
    assert.equal(game.state().phase, phase);
    if (phase !== "locked") game.next();
  }
  assert.deepEqual(game.reports, []);
  assert.equal(game.control("end").error, undefined);
});

test("a full disk keeps the results on screen, and a retry saves one report", async () => {
  let full = true;
  const save = () => {
    if (full) throw Error("disk full");
  };
  const game = party(room([item(), item()], { save }), "Ari");
  await game.play(right);
  assert.match(game.control("podium").error!, /Could not save report/);
  assert.equal(game.state().phase, "results");
  // The host can also go on playing.
  await game.play(right);
  full = false;
  assert.equal(game.control("podium").error, undefined);
  assert.deepEqual(
    game.reports.map(({ rounds }) => rounds.length),
    [2],
  );
});

test("two hosts who press at once save one report and never skip a question", async () => {
  for (const second of ["podium", "next", "end"]) {
    const game = party(room([item(), item()]), "Ari");
    const cohost = game.device(true);
    cohost.send("resume", { pin: game.pin });
    await game.play(right);
    const screen = { pin: game.pin, index: 0, phase: "results" };
    assert.equal(game.host.send("podium", screen).error, undefined);
    assert.match(cohost.send(second, screen).error!, /already moved on/);
    assert.equal(game.state().phase, "finished");
    assert.equal(game.reports.length, 1);
  }
});

test("a phone cannot end the evening", async () => {
  const game = party(room([item(), item()]), "Ari");
  await game.play(right);
  assert.match(game.control("podium", {}, game.phones[0]).error!, /Host only/);
  assert.equal(game.state().phase, "results");
});

const names = (game: ReturnType<typeof party>) =>
  game.state().ranks.map(({ name }) => name);

test("a removed player is told on every screen, and the name is free at once", async () => {
  const game = party(room(), "Ari", "Bo");
  const [ari, bo] = game.phones;
  const tab = game.device();
  tab.send("join", { pin: game.pin, token: ari.token });
  assert.equal(game.control("remove", { name: "Ari" }).error, undefined);
  for (const { screen } of [ari, tab])
    assert.deepEqual(screen.events.at(-1), ["removed", undefined]);
  assert.ok(bo.screen.events.every(([event]) => event !== "removed"));
  assert.deepEqual(names(game), ["Bo"]);
  // The same phone can join again, with the same name or a new one.
  const again = ari.send("join", { pin: game.pin, name: "Ari" });
  assert.equal(again.error, undefined);
  assert.notEqual(again.token, ari.token);
  await until(() => names(game).length === 2);
  assert.deepEqual(names(game).sort(), ["Ari", "Bo"]);
});

test("a removed phone does not slip back in with what it saved", async () => {
  const joinKey = "a".repeat(32);
  const game = party(room(), "Ari");
  const cleo = game.device();
  cleo.send("join", { pin: game.pin, name: "Cleo", joinKey });
  await until(() => names(game).includes("Cleo"));
  cleo.drop();
  for (const name of ["Ari", "Cleo"])
    assert.equal(game.control("remove", { name }).error, undefined);
  // One phone knows its token. The other never got the reply to its first try.
  for (const saved of [
    { token: game.phones[0].token },
    { name: "Cleo", joinKey },
  ]) {
    const phone = game.device();
    const reply = phone.send("join", { pin: game.pin, ...saved });
    assert.equal(reply.error, "Please join again");
    assert.equal(phone.screen.state, undefined);
  }
  assert.deepEqual(names(game), []);
  const fresh = { pin: game.pin, name: "Cleo", joinKey: "b".repeat(32) };
  assert.equal(game.device().send("join", fresh).error, undefined);
});

test("only a host removes players, by name and only in the lobby", async () => {
  const game = party(room([item(), item()]), "Ari", "Bo");
  const [ari] = game.phones;
  assert.match(game.control("remove", { name: "Bo" }, ari).error!, /Host only/);
  for (const name of ["Cleo", "", undefined, { length: 1 }])
    assert.match(game.control("remove", { name }).error!, /already left/);
  game.next();
  assert.match(game.control("remove", { name: "Bo" }).error!, /lobby/);
  assert.deepEqual(names(game), ["Ari", "Bo"]);
  for (const { screen } of [game.host, ...game.phones])
    for (const { token } of game.phones)
      assert.ok(!JSON.stringify(screen.events).includes(token!));
});

test("a closed door stops new players only, and can be opened again", async () => {
  const game = party(room([item(), item()]), "Ari");
  const joinKey = "c".repeat(32);
  const bo = { pin: game.pin, name: "Bo", joinKey };
  assert.equal(game.device().send("join", bo).error, undefined);
  const cleo = { pin: game.pin, name: "Cleo" };
  const back = { pin: game.pin, token: game.phones[0].token };
  async function check() {
    assert.equal(game.control("door", { closed: true }).error, undefined);
    assert.equal(game.state().closed, true);
    assert.match(game.device().send("join", cleo).error!, /not let.* new/);
    // Those who have joined come back, also one who never got the first reply.
    for (const known of [back, bo])
      assert.equal(game.device().send("join", known).error, undefined);
  }
  await check();
  await game.play(right);
  await check();
  assert.equal(game.control("door", { closed: false }).error, undefined);
  assert.ok(!game.state().closed);
  assert.equal(game.device().send("join", cleo).error, undefined);
});

test("only a host uses the door, whatever happens on screen meanwhile", () => {
  const game = party(room(), "Ari");
  const ari = game.phones[0];
  assert.match(game.control("door", { closed: true }, ari).error!, /Host only/);
  assert.ok(game.control("door", { closed: "yes" }).error);
  assert.ok(!game.state().closed);
  // The timer may have moved the game on since the host reached for the door.
  const before = { pin: game.pin, index: 0, phase: "lobby", closed: true };
  game.next();
  assert.equal(game.host.send("door", before).error, undefined);
  assert.equal(game.state().closed, true);
  assert.ok(game.host.send("door", { ...before, pin: "000000" }).error);
});

test("a game needs a saved quiz, a phone joins once, and a message needs a reply", async () => {
  const empty = room([]);
  assert.equal(
    empty.device(true).send("start", { id: "rules" }).error,
    "Choose a saved quiz",
  );
  const { device } = room();
  for (const id of [undefined, 5, ["rules"]])
    assert.equal(
      device(true).send("start", { id }).error,
      "Choose a saved quiz",
    );
  const game = party(room(), "Ari");
  const again = { pin: game.pin, name: "Someone else" };
  assert.equal(game.phones[0].send("join", again).error, "Already joined");
  // Arrivals are shown together, so a second one would come with the first.
  await until(() => game.state().ranks.length > 0);
  assert.equal(game.state().ranks.length, 1);
  const { index, phase } = game.state();
  game.host.tell("next", { pin: game.pin, index, phase });
  assert.equal(game.state().phase, "lobby");
});

test("a game needs a player, also when the only one was removed just now", () => {
  const game = party(room(), "Ari");
  assert.equal(game.control("remove", { name: "Ari" }).error, undefined);
  assert.equal(game.control("next").error, "Wait for a player to join.");
  assert.equal(game.state().phase, "lobby");
  const bo = game.device();
  bo.send("join", { pin: game.pin, name: "Bo" });
  game.next();
  assert.equal(game.state().phase, "question");
});

test("a host who has confirmed the end gets it, also when the game has moved on", () => {
  const game = party(room([item()]), "Ari");
  const lobby = { index: 0, phase: "lobby" };
  game.next();
  // Someone else's screen may still show the lobby.
  assert.ok(game.control("end", lobby).error);
  assert.ok(game.control("end", { ...lobby, confirmed: "yes" }).error);
  assert.equal(
    game.control("end", { ...lobby, confirmed: true }, game.phones[0] as any)
      .error,
    "Host only",
  );
  assert.equal(
    game.control("end", { ...lobby, confirmed: true }).error,
    undefined,
  );
  assert.equal(game.phones[0].screen.events.at(-1)![0], "closed");
});

test("a missing phase reports the wait failure instead of hanging the suite", async () => {
  const started = performance.now();
  await assert.rejects(
    until(() => performance.now() - started > 100, 5),
    /Condition was not met within 5 ms/,
  );
  await until(() => true, 0);
});
