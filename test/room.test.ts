import test from "node:test";
import assert from "node:assert/strict";
import type { State } from "../src/types.ts";
import { item } from "./question.ts";
import {
  party,
  position,
  room,
  until,
  untilPhase,
  untilPhaseEnds,
} from "./room.ts";

// The waits that other tests rely on. Without a deadline, a phase that never
// comes would stop the whole suite without a word.

const at = (phase: State["phase"], index = 0) => ({ phase, index }) as State;

// Gives the next state at every look, as a screen that hears from the game.
function screen(...states: (State | undefined)[]) {
  const left = [...states];
  return { left, latest: () => left.shift() };
}

const timers = () =>
  process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;

test("a missing phase reports the wait failure instead of hanging the suite", async () => {
  const started = performance.now();
  await assert.rejects(
    until(() => performance.now() - started > 100, 5),
    /Condition was not met within 5 ms/,
  );
  await until(() => true, 0);
});

test("a phase that is there already needs no wait and leaves no timer", async () => {
  const before = timers();
  // Without any time, only the first look can succeed.
  await untilPhase(() => at("results"), "results", 0);
  await untilPhaseEnds(() => at("question"), "golden", 0);
  await untilPhase(() => at("results"), "results");
  assert.ok(timers() <= before);
});

test("a wait looks again until the phase has come, or has ended", async () => {
  const coming = screen(
    undefined,
    at("locked"),
    at("spotlight"),
    at("results"),
  );
  await untilPhase(coming.latest, "results");
  assert.deepEqual(coming.left, []);
  // Nothing heard yet does not mean that the phase is over.
  const ending = screen(undefined, at("golden"), at("golden"), at("question"));
  await untilPhaseEnds(ending.latest, "golden");
  assert.deepEqual(ending.left, []);
});

test("a stuck game fails with what was wanted and what was seen last", async () => {
  const timings = { goldenMs: 60_000, lockedMs: 60_000, spotlightMs: 0 };
  // Opens the second question, so that the place in the quiz is not just 0.
  const second = (question = item()) => {
    const game = party(room([item(), question], { timings }), "Ari");
    game.next();
    assert.equal(game.control("skip").error, undefined);
    return game;
  };
  const locked = second();
  locked.next();
  const golden = second({ ...item(), golden: true });
  const lobby = party(room(), "Ari");
  const before = timers();
  for (const [wait, seen] of [
    [
      () => untilPhase(locked.state, "results", 5),
      'wanted "results", last seen "locked" at index 1',
    ],
    [
      () => untilPhaseEnds(golden.state, "golden", 5),
      'wanted the end of "golden", last seen "golden" at index 1',
    ],
    [
      () => untilPhase(lobby.state, "question", 5),
      'wanted "question", last seen "lobby"',
    ],
    [
      () => untilPhase(() => undefined, "lobby", 5),
      'wanted "lobby", no state has arrived',
    ],
  ] as const)
    await assert.rejects(wait, {
      message: "Condition was not met within 5 ms: " + seen,
    });
  assert.ok(timers() <= before);
});

function scheduledRoom() {
  let now = 10_000;
  const pending = new Set<{
    at: number;
    keepAlive: boolean;
    run: () => void;
  }>();
  const runtime = {
    now: () => now,
    random: (_max: number) => 0,
    anonymousRandom: (_max: number) => 0,
    scheduleTimeout(
      run: () => void,
      ms: number,
      options?: { keepAlive: boolean },
    ) {
      const job = {
        at: now + Math.max(0, ms),
        keepAlive: !!options?.keepAlive,
        run,
      };
      pending.add(job);
      return () => {
        pending.delete(job);
      };
    },
  };
  const atTime = (time: number) => {
    const job = [...pending].find(({ at }) => at === time);
    assert.ok(job, `expected a timer at ${time}`);
    return job;
  };
  const runAt = (time: number) => {
    const job = atTime(time);
    pending.delete(job);
    now = time;
    job.run();
  };
  return {
    runtime,
    pending,
    atTime,
    runAt,
    setNow: (time: number) => {
      now = time;
    },
  };
}

test("the room uses its clock and cancels obsolete phase and close timers", () => {
  const { runtime, pending, atTime, setNow } = scheduledRoom();
  const game = party(
    room([{ ...item(), seconds: 10 }], {
      runtime,
      timings: { lockedMs: 100, spotlightMs: 200 },
    }),
    "Ari",
    "Bo",
  );
  assert.equal(atTime(10_050).keepAlive, true, "roster update");
  game.next();
  assert.equal(game.state().serverTime, 10_000);
  assert.equal(game.state().deadline, 20_000);
  const obsolete = atTime(20_000);
  assert.equal(obsolete.keepAlive, false, "voting timer");
  setNow(12_500);
  assert.equal(
    game.phones[0].send("vote", { index: 0, answer: [0] }).error,
    undefined,
  );
  setNow(20_000);
  assert.equal(
    game.phones[1].send("vote", { index: 0, answer: [0] }).error,
    "Voting is closed",
  );
  game.next();
  assert.equal(game.state().phase, "locked");
  assert.equal(game.state().deadline, 20_100);
  assert.equal(pending.has(obsolete), false);
  assert.equal(atTime(20_100).keepAlive, false, "phase timer");
  assert.deepEqual(game.control("questionBox", { action: "open" }), {});
  assert.equal(atTime(20_050).keepAlive, false, "question box update");
  const before = game.host.screen.events.length;
  obsolete.run();
  assert.equal(
    game.host.screen.events.length,
    before,
    "obsolete voting callback",
  );
  const outstanding = [...pending];
  assert.equal(game.control("end", { confirmed: true }).error, undefined);
  assert.equal(pending.size, 0);
  const closed = game.host.screen.events.length;
  for (const timer of outstanding) timer.run();
  assert.equal(game.host.screen.events.length, closed, "callback after close");
  assert.equal(pending.size, 0);
});

test("the room uses supplied gameplay entropy when mixing answers", () => {
  const calls: number[] = [];
  const { runtime } = scheduledRoom();
  runtime.random = (max) => {
    calls.push(max);
    return 0;
  };
  const game = party(room([item()], { runtime, start: { mix: true } }), "Ari");
  game.next();
  assert.deepEqual(calls, [4, 3, 2]);
  assert.deepEqual(
    game.state().question?.options.map(({ text }) => text),
    ["Option 1", "Option 2", "Option 3", "Option 0"],
  );
  game.control("end", { confirmed: true });
});

test("rejoining cancels the lost-player deadline using the room clock", () => {
  const { runtime, pending, setNow, atTime } = scheduledRoom();
  const game = party(
    room([item()], {
      runtime,
      start: { untimed: true },
      timings: { allInMs: 200, lostMs: 300, lockedMs: 100, spotlightMs: 200 },
    }),
    "Ari",
    "Bo",
  );
  game.next();
  setNow(11_000);
  game.phones[1].drop();
  assert.equal(
    game.phones[0].send("vote", { index: 0, answer: [0] }).error,
    undefined,
  );
  const lost = atTime(11_300);
  const back = game.device();
  setNow(11_100);
  assert.equal(
    back.send("join", { pin: game.pin, token: game.phones[1].token }).error,
    undefined,
  );
  assert.equal(pending.has(lost), false);
  lost.run();
  assert.equal(back.screen.state?.phase, "question");
  assert.equal(back.screen.state?.serverTime, 11_100);
  assert.equal(back.send("vote", { index: 0, answer: [1] }).error, undefined);
  assert.equal(atTime(11_300).keepAlive, false);
  game.control("end", { confirmed: true });
});

test("anonymous results and a pending report keep the same snapshot across a retry", () => {
  const { runtime, setNow, atTime, runAt } = scheduledRoom();
  const attempts: { date: string; key: string }[] = [];
  const draws: number[] = [];
  runtime.anonymousRandom = (max) => {
    draws.push(max);
    return 0;
  };
  const game = party(
    room([item(2, "anonymous", [])], {
      runtime,
      timings: { lockedMs: 100, spotlightMs: 200 },
      save(report, key) {
        attempts.push({ date: report.date, key });
        if (attempts.length === 1) return { status: "uncertain" };
      },
    }),
    "Ari",
    "Bo",
  );
  game.next();
  game.phones[0].send("vote", { index: 0, answer: [0] });
  game.phones[1].send("vote", { index: 0, answer: [1] });
  game.next();
  runAt(10_100);
  runAt(10_300);
  game.phones[0].tell("cheer", {
    pin: game.pin,
    index: 0,
    phase: "results",
    kind: 1,
  });
  assert.equal(atTime(10_550).keepAlive, true, "cheer batch");
  runAt(10_550);
  assert.deepEqual(game.host.screen.events.at(-1), ["cheers", [0, 1, 0]]);
  assert.match(game.control("podium").error ?? "", /Retry/);
  setNow(12_000);
  assert.deepEqual(game.control("podium"), {});
  assert.deepEqual(attempts[0], attempts[1]);
  assert.equal(attempts[0].date, new Date(10_550).toISOString());
  assert.match(
    attempts[0].key,
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/,
  );
  assert.match(game.phones[0].token ?? "", /^[0-9a-f]{48}$/);
  assert.match(game.pin, /^[1-9][0-9]{5}$/);
  assert.deepEqual(draws, [2]);
  assert.deepEqual(
    game.reports[0].rounds[0].results.map(({ name, answer }) => [name, answer]),
    [
      [undefined, [1]],
      [undefined, [0]],
    ],
  );
  game.control("end", { confirmed: true });
});

function lobbyQuestion(prompt: string) {
  return {
    ...item(),
    prompt,
    image: undefined,
    options: [{ text: "First" }, { text: "Second" }],
  };
}

function mixedLobby() {
  const clock = scheduledRoom();
  const questions = [lobbyQuestion("One"), lobbyQuestion("Two")];
  const source = room(questions, {
    start: { mix: true, untimed: true },
    runtime: clock.runtime,
  });
  const game = party(source);
  const { pin } = game;
  const joinKey = "b".repeat(32);
  const ari = game.device();
  const { token } = ari.send("join", {
    pin,
    name: "Ari",
    joinKey,
    animal: "cat",
  });
  const bo = game.device();
  const { token: boToken } = bo.send("join", { pin, name: "Bo" });
  assert.deepEqual(game.host.send("resume", { pin }), { pin });
  assert.deepEqual(game.control("teams", { count: 2 }), {});
  assert.deepEqual(ari.send("team", { pin, team: "Foxes" }), {});
  assert.deepEqual(game.control("door", { closed: true }), {});
  assert.deepEqual(game.control("allowCheers", { enabled: false }), {});
  assert.deepEqual(game.control("pace", { seconds: 5 }), {});
  assert.deepEqual(game.control("pause", { paused: true }), {});
  clock.runAt(10_050);
  ari.drop();
  bo.drop();
  game.host.drop();
  clock.setNow(12_000);

  const snapshot = source.takeLobbySnapshot();
  assert.equal(snapshot.players[0].lostAt, 10_050);
  assert.deepEqual(
    snapshot.quiz.questions.map((q) => q.prompt),
    ["Two", "One"],
  );
  assert.deepEqual(source.device(true).send("active", {}), { pin: undefined });

  return { snapshot, pin, joinKey, token, boToken, clock };
}

function assertLobbySettings(lobby: State) {
  assert.deepEqual(lobby.teams?.find(({ name }) => name === "Foxes")?.members, [
    "Ari",
  ]);
  assert.equal(lobby.ranks[0].animal, "cat");
  assert.equal(lobby.closed, true);
  assert.equal(lobby.untimed, true);
  assert.equal(lobby.samePoints, true);
  assert.equal(lobby.cheersOff, true);
  assert.equal(lobby.auto, 5);
  assert.equal(lobby.paused, true);
}

test("a detached lobby resumes through the normal room entry points", () => {
  const { snapshot, pin, joinKey, token, boToken, clock } = mixedLobby();
  const destination = room([], {
    runtime: clock.runtime,
    save: (_report, key) => {
      assert.equal(key, snapshot.reportKey);
      return { status: "committed", id: key };
    },
  });
  destination.restoreLobby(structuredClone(snapshot));
  const host = destination.device(true);
  const phone = destination.device();
  assert.deepEqual(phone.send("resume", { pin }), {
    error: "Game unavailable",
  });
  assert.deepEqual(host.send("resume", { pin }), { pin });
  const control = (event: string) =>
    host.send(event, { pin, ...position(host.screen.state!) });
  assert.equal(control("next").error, undefined);
  assert.equal(host.screen.state?.phase, "question");
  assertLobbySettings(host.screen.log[0]);
  assert.deepEqual(phone.send("join", { pin, name: "Ari", joinKey }), {
    pin,
    token,
  });
  assert.equal(phone.screen.state?.question?.prompt, "Two");
  assert.equal(phone.screen.state?.question?.options[0].text, "Second");
  assert.equal(phone.send("vote", { index: 0, answer: [1] }).myCorrect, undefined);
  const lost = clock.atTime(72_000);
  const bo = destination.device();
  assert.deepEqual(bo.send("join", { pin, token: boToken }), {
    pin,
    token: boToken,
  });
  assert.equal(clock.pending.has(lost), false);
  assert.equal(bo.send("vote", { index: 0, answer: [0] }).myCorrect, undefined);
  clock.runAt(13_200);
  clock.runAt(13_200);
  clock.runAt(13_200);
  assert.deepEqual(control("podium"), {});
  assert.equal(destination.reports.length, 1);
  const payloads = JSON.stringify([host.screen.events, phone.screen.events]);
  for (const secret of [
    token!,
    joinKey,
    snapshot.reportKey,
    snapshot.players[0].id,
  ])
    assert.equal(payloads.includes(secret), false);
  assert.deepEqual(control("end"), {});
});

function emptyLobby() {
  const source = room([lobbyQuestion("Sample")]);
  const game = party(source);
  game.host.send("resume", { pin: game.pin });
  game.host.drop();
  return source.takeLobbySnapshot();
}

test("lobby capture waits for attached screens and queued notifications", () => {
  const { runtime, runAt, pending } = scheduledRoom();
  const source = room([lobbyQuestion("Sample")], { runtime });
  const game = party(source, "Ari");
  assert.deepEqual(game.host.send("resume", { pin: game.pin }), {
    pin: game.pin,
  });
  runAt(10_050);
  assert.throws(() => source.takeLobbySnapshot(), /not ready/);
  assert.deepEqual(game.control("questionBox", { action: "open" }), {});
  game.phones[0].drop();
  game.host.drop();
  assert.throws(() => source.takeLobbySnapshot(), /not ready/);
  runAt(10_100);
  assert.equal(pending.size, 0);
  assert.equal(source.takeLobbySnapshot().questionBox.open, true);
});

test("lobby capture waits for roster updates and the starting host's confirmation", () => {
  const clock = scheduledRoom();
  const source = room([lobbyQuestion("Sample")], { runtime: clock.runtime });
  const game = party(source, "Ari");
  game.host.send("resume", { pin: game.pin });
  game.phones[0].drop();
  game.host.drop();
  assert.throws(() => source.takeLobbySnapshot(), /not ready/);
  clock.runAt(10_050);
  source.takeLobbySnapshot();

  const unconfirmed = room([lobbyQuestion("Sample")]);
  party(unconfirmed).host.drop();
  assert.throws(() => unconfirmed.takeLobbySnapshot(), /not ready/);
});

test("invalid lobby snapshots leave a fresh destination available", () => {
  const snapshot = emptyLobby();
  const destination = room();
  const badQuiz = (overrides: object) => ({
    ...snapshot,
    quiz: {
      ...snapshot.quiz,
      questions: [{ ...snapshot.quiz.questions[0], ...overrides }],
    },
  });
  const player = {
    id: "00000000-0000-4000-8000-000000000001",
    token: "1".repeat(48),
    name: "Ari",
    joinKey: "a".repeat(32),
    lostAt: 0,
  };
  const altered = [
    null,
    { ...snapshot, version: 2 },
    { ...snapshot, phase: "results" },
    { ...snapshot, hostAuthority: true },
    { ...snapshot, questionBox: { ...snapshot.questionBox, injected: true } },
    { ...snapshot, players: [{ ...player, lostAt: undefined }] },
    { ...snapshot, players: [{ ...player, team: "Owls" }] },
    { ...snapshot, players: [player, { ...player, name: "Bo" }] },
    { ...snapshot, players: [player], removed: [player.joinKey] },
    { ...snapshot, orphanIds: [player.id] },
    badQuiz({ correct: [9] }),
    badQuiz({ prompt: " Sample " }),
    badQuiz({ extra: { anything: true } }),
  ];
  for (const bad of altered)
    assert.throws(() => destination.restoreLobby(bad), /Invalid lobby/);
  const host = destination.device(true);
  assert.equal(host.send("active", {}).pin, undefined);
  destination.restoreLobby(JSON.parse(JSON.stringify(snapshot)));
  assert.equal(host.send("active", {}).pin, snapshot.pin);
  assert.throws(() => destination.restoreLobby(snapshot), /not ready/);
});

test("a rejected capture leaves its original lobby available", () => {
  const source = room([lobbyQuestion(" Sample ")]);
  const game = party(source);
  game.host.send("resume", { pin: game.pin });
  game.host.drop();
  assert.throws(() => source.takeLobbySnapshot(), /Invalid lobby quiz/);
  const host = source.device(true);
  assert.deepEqual(host.send("resume", { pin: game.pin }), { pin: game.pin });
  assert.equal(host.screen.state?.phase, "lobby");
  host.send("end", { pin: game.pin, confirmed: true });
});

test("a failed cover derivation still restores an accessible lobby", () => {
  const snapshot = emptyLobby();
  const destination = room([], {
    photos: {
      present: (q) => q,
      publish: () => {
        throw Error("cover");
      },
      clear() {},
    },
  });
  destination.restoreLobby(snapshot);
  const host = destination.device(true);
  assert.deepEqual(host.send("resume", { pin: snapshot.pin }), {
    pin: snapshot.pin,
  });
  assert.equal(host.screen.state?.phase, "lobby");
  host.send("end", { pin: snapshot.pin, confirmed: true });
});

test("an outstanding start lookup keeps an empty room unavailable for restore", async () => {
  const loaded = Promise.withResolvers<undefined>();
  const destination = room([], { getQuiz: () => loaded.promise });
  const host = destination.device(true);
  const snapshot = emptyLobby();
  const starting = host.sendAsync("start", { id: "rules" });
  assert.throws(() => destination.restoreLobby(snapshot), /not ready/);
  loaded.resolve(undefined);
  assert.deepEqual(await starting, { error: "Choose a saved quiz" });
  destination.restoreLobby(snapshot);
  assert.equal(host.send("active", {}).pin, snapshot.pin);
});

test("live phases and a pending write block lobby handoff", async () => {
  const clock = scheduledRoom();
  const write = Promise.withResolvers<void>();
  const source = room([item()], {
    runtime: clock.runtime,
    photos: { present: (q) => q, clear() {} },
    timings: { lockedMs: 100, spotlightMs: 200 },
    save: () => write.promise,
  });
  const game = party(source, "Ari");
  game.next();
  for (const phase of ["loading", "question", "locked"]) {
    assert.equal(game.state().phase, phase);
    assert.throws(() => source.takeLobbySnapshot(), /not ready/);
    if (phase !== "locked") game.next();
  }
  clock.runAt(10_100);
  clock.runAt(10_300);
  assert.equal(game.state().phase, "results");
  assert.throws(() => source.takeLobbySnapshot(), /not ready/);
  const saving = game.host.sendAsync("podium", {
    pin: game.pin,
    ...position(game.state()),
  });
  assert.deepEqual(
    game.control("end", { confirmed: true }).error,
    "The report is being saved.",
  );
  assert.throws(() => source.takeLobbySnapshot(), /not ready/);
  assert.throws(() => source.restoreLobby(emptyLobby()), /not ready/);
  write.resolve();
  assert.deepEqual(await saving, {});
});

test("shared PIN reservations reject a colliding restore without disturbing its owner", () => {
  const held = new Map<string, object>();
  const pinLeases = {
    reserve(pin = "123456") {
      if (held.has(pin)) return undefined;
      const identity = {};
      held.set(pin, identity);
      return {
        pin,
        release() {
          if (held.get(pin) === identity) held.delete(pin);
        },
      };
    },
  };
  const snapshot = emptyLobby();
  const first = room([lobbyQuestion("A")], { pinLeases });
  const second = room([lobbyQuestion("B")], { pinLeases });
  first.restoreLobby(snapshot);
  assert.throws(() => second.restoreLobby(snapshot), /PIN unavailable/);
  const host = first.device(true);
  assert.deepEqual(host.send("resume", { pin: snapshot.pin }), {
    pin: snapshot.pin,
  });
  host.drop();
  first.takeLobbySnapshot();
  second.restoreLobby(snapshot);
  first.shutdown();
  const other = second.device(true);
  assert.deepEqual(other.send("resume", { pin: snapshot.pin }), {
    pin: snapshot.pin,
  });
  second.shutdown();
});

test("two rooms reserve distinct PINs when the first candidate collides", () => {
  const held = new Map<string, object>();
  const candidates = ["123456", "123456", "654321"];
  const releases: Array<() => void> = [];
  const pinLeases = {
    reserve(requested?: string) {
      let pin = requested ?? candidates.shift();
      while (pin && held.has(pin) && requested === undefined)
        pin = candidates.shift();
      if (!pin || held.has(pin)) return undefined;
      const id = {};
      held.set(pin, id);
      const release = () => {
        if (held.get(pin!) === id) held.delete(pin!);
      };
      releases.push(release);
      return { pin, release };
    },
  };
  const first = room([lobbyQuestion("A")], { pinLeases });
  const second = room([lobbyQuestion("B")], { pinLeases });
  const hostA = first.device(true),
    hostB = second.device(true);
  assert.equal(hostA.send("start", { id: "rules" }).pin, "123456");
  assert.equal(hostB.send("start", { id: "rules" }).pin, "654321");
  first.shutdown();
  const third = room([lobbyQuestion("C")], { pinLeases });
  const snapshot = emptyLobby();
  snapshot.pin = "123456";
  third.restoreLobby(snapshot);
  releases[0]();
  assert.equal(held.has("123456"), true);
  second.shutdown();
  third.shutdown();
  assert.equal(held.size, 0);
});

test("PIN exhaustion does not publish a second room or disturb its owner", () => {
  let held = false;
  const pinLeases = {
    reserve() {
      if (held) return undefined;
      held = true;
      return { pin: "123456", release: () => { held = false; } };
    },
  };
  const first = room([lobbyQuestion("A")], { pinLeases });
  const second = room([lobbyQuestion("B")], { pinLeases });
  const a = first.device(true);
  const b = second.device(true);
  assert.equal(a.send("start", { id: "rules" }).pin, "123456");
  assert.deepEqual(b.send("start", { id: "rules" }), { error: "Game unavailable" });
  assert.equal(b.screen.state, undefined);
  assert.equal(b.send("active", {}).pin, undefined);
  assert.deepEqual(a.send("resume", { pin: "123456" }), { pin: "123456" });
  assert.equal(held, true);
  first.shutdown();
  second.shutdown();
  assert.equal(held, false);
});
