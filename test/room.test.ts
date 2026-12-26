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
