import test from "node:test";
import assert from "node:assert/strict";
import type { State } from "../src/types.ts";
import { item } from "./question.ts";
import { party, room, until, untilPhase, untilPhaseEnds } from "./room.ts";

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
