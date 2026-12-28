import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { memeTime } from "../src/meme.ts";
import type { Question } from "../src/types.ts";
import { item } from "./question.ts";
import { party, room } from "./room.ts";

// A game that moves on by itself, on a clock that only moves when told to.

const timings = {
  goldenMs: 10,
  lockedMs: 10,
  spotlightMs: 10,
  loadingMs: 20_000,
  allInMs: 1_000,
};
const photos = { present: (q: Question) => q, clear() {} };
type Options = NonNullable<Parameters<typeof room>[1]>;

function evening(
  t: TestContext,
  questions: Question[],
  { seconds = 10, ...options }: Options & { seconds?: number } = {},
) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const same = room(questions, { timings, ...options });
  const game = party(same, "Ari", "Bo");
  assert.equal(game.control("pace", { seconds }).error, undefined);
  const wait = (ms: number) => t.mock.timers.tick(ms);
  const at = () => [game.state().phase, game.state().index];
  const vote = (answer = [0]) =>
    game.phones.map(({ send }) =>
      send("vote", { index: game.state().index, answer }),
    );
  // Lets the voting and the reveal run out, up to the results.
  const untilResults = () => {
    wait(20_000);
    wait(10);
    wait(10);
    assert.equal(game.state().phase, "results");
  };
  const pause = (paused: boolean, from = game.host) =>
    game.control("pause", { paused }, from);
  return { ...game, wait, at, vote, untilResults, pause };
}

test("a whole game runs from one click to the podium and stops there", (t) => {
  const golden = { ...item(), golden: true };
  const game = evening(t, [item(), golden, item()]);
  game.next();
  for (const index of [0, 1, 2]) {
    if (index === 1) game.wait(10);
    assert.deepEqual(game.at(), ["question", index]);
    game.untilResults();
    const { deadline, auto } = game.state();
    assert.equal(deadline - Date.now(), 10_000);
    assert.equal(auto, 10);
    game.wait(9_999);
    assert.deepEqual(game.at(), ["results", index]);
    game.wait(1);
  }
  assert.equal(game.state().phase, "finished");
  assert.equal(game.state().deadline, 0);
  assert.equal(game.reports.length, 1);
  assert.equal(game.reports[0].rounds.length, 3);
  const { length } = game.host.screen.events;
  game.wait(600_000);
  assert.equal(game.host.screen.events.length, length, "nothing runs on");
});

test("without the setting the results stay up until a host moves on", (t) => {
  const game = evening(t, [item(), item()], { seconds: 0 });
  game.next();
  game.untilResults();
  assert.equal(game.state().deadline, 0);
  assert.equal(game.state().auto, undefined);
  game.wait(600_000);
  assert.deepEqual(game.at(), ["results", 0]);
  assert.match(game.pause(true).error!, /by itself/);
});

test("a pause holds the results, and going on starts the countdown again", (t) => {
  const game = evening(t, [item(), item(), item()]);
  game.next();
  game.untilResults();
  game.wait(8_000);
  const before = game.phones[0].screen.events.length;
  assert.equal(game.pause(true).error, undefined);
  assert.equal(game.state().paused, true);
  assert.equal(game.state().deadline, 0);
  game.wait(600_000);
  assert.deepEqual(game.at(), ["results", 0]);
  assert.equal(game.pause(false).error, undefined);
  assert.equal(game.state().deadline - Date.now(), 10_000);
  assert.equal(
    game.phones[0].screen.events.length,
    before,
    "a pause leaves the phones alone",
  );
  game.wait(10_000);
  assert.deepEqual(game.at(), ["question", 1]);
  // Moving on by hand ends the pause as well.
  game.untilResults();
  game.pause(true);
  game.next();
  assert.deepEqual(game.at(), ["question", 2]);
  game.untilResults();
  assert.ok(!game.state().paused);
  game.wait(10_000);
  assert.equal(game.state().phase, "finished");
});

test("a pause that comes just too late holds the next results", (t) => {
  const game = evening(t, [item(), item()]);
  game.next();
  game.untilResults();
  const late = { pin: game.pin, index: 0, phase: "results", paused: true };
  game.wait(10_000);
  assert.equal(game.host.send("pause", late).error, undefined);
  assert.deepEqual(game.at(), ["question", 1]);
  game.untilResults();
  game.wait(600_000);
  assert.deepEqual(game.at(), ["results", 1]);
});

test("a click around the time of the timer never skips a question", (t) => {
  const game = evening(t, [item(), item(), item()]);
  game.next();
  game.untilResults();
  game.wait(9_999);
  game.next();
  assert.deepEqual(game.at(), ["question", 1]);
  game.wait(10_000);
  assert.deepEqual(game.at(), ["question", 1], "the old timer is gone");
  game.wait(10_000);
  game.wait(10);
  game.wait(10);
  const screen = { pin: game.pin, index: 1, phase: "results" };
  assert.deepEqual(game.at(), ["results", 1]);
  game.wait(10_000);
  assert.match(game.host.send("next", screen).error!, /already moved on/);
  assert.deepEqual(game.at(), ["question", 2]);
});

test("the game waits when the last screen is gone, and goes on when one is back", (t) => {
  const game = evening(t, [item(), item(), item()]);
  const cohost = game.device(true);
  cohost.send("resume", { pin: game.pin });
  game.next();
  game.untilResults();
  // Another screen still shows the game.
  game.host.drop();
  game.wait(5_000);
  cohost.drop();
  game.wait(600_000);
  const phone = game.phones[0].screen;
  assert.deepEqual([phone.state!.phase, phone.state!.index], ["results", 0]);
  const back = game.device(true);
  assert.equal(back.send("resume", { pin: game.pin }).error, undefined);
  assert.equal(back.screen.state!.deadline - Date.now(), 10_000);
  // A second screen does not start the countdown over.
  game.wait(6_000);
  const second = game.device(true);
  second.send("resume", { pin: game.pin });
  assert.equal(second.screen.state!.deadline - Date.now(), 4_000);
  game.wait(4_000);
  assert.equal(back.screen.state!.index, 1);
  // Lost during a question: the question ends, and then the game waits.
  back.drop();
  second.drop();
  game.wait(20_000);
  game.wait(10);
  game.wait(600_000);
  assert.deepEqual([phone.state!.phase, phone.state!.index], ["results", 1]);
});

test("a report that cannot be saved stops the game, tells the hosts and can be retried", (t) => {
  let full = true;
  const save = () => {
    if (full) return { status: "not-written" } as const;
  };
  const game = evening(t, [item(), item()], { save });
  game.next();
  game.untilResults();
  // The host asks for the podium early. The next question must not follow.
  assert.match(game.control("podium").error!, /Could not save report/);
  game.wait(600_000);
  assert.deepEqual(game.at(), ["results", 0]);
  assert.equal(game.state().paused, true);
  game.pause(false);
  game.wait(10_000);
  game.untilResults();
  game.wait(10_000);
  assert.deepEqual(game.at(), ["results", 1]);
  assert.match(game.state().problem!, /Could not save report/);
  assert.equal(game.state().paused, true);
  const again = game.device();
  again.send("join", { pin: game.pin, token: game.phones[0].token });
  assert.equal(again.screen.state!.phase, "results");
  assert.equal(again.screen.state!.problem, undefined);
  assert.ok(
    game.phones.every(
      ({ screen }) => !JSON.stringify(screen.events).includes("Could not save"),
    ),
  );
  game.wait(600_000);
  assert.deepEqual(game.reports, []);
  full = false;
  game.next();
  assert.equal(game.state().phase, "finished");
  assert.equal(game.state().problem, undefined);
  assert.equal(game.reports.length, 1);
});

test("photos that cannot be read stop the game too", (t) => {
  let broken = false;
  const present = (q: Question) => {
    if (broken) throw Error("ENOENT");
    return {
      ...q,
      image: undefined,
      options: q.options.map(({ text }) => ({ text })),
    };
  };
  const game = evening(t, [item(), item()], {
    photos: { present, clear() {} },
  });
  game.next();
  game.untilResults();
  broken = true;
  game.wait(10_000);
  assert.deepEqual(game.at(), ["results", 0]);
  assert.match(game.state().problem!, /Cannot load question photos/);
  broken = false;
  game.pause(false);
  assert.ok(!game.state().problem);
  game.wait(10_000);
  assert.deepEqual(game.at(), ["question", 1]);
});

test("a meme plays to its end before the game moves on", (t) => {
  const text = "x".repeat(120);
  const meme = { image: "/images/m", text, motion: "glide" as const };
  const game = evening(t, [{ ...item(), meme }, item()], { seconds: 5 });
  game.next();
  game.untilResults();
  const needed = Math.round(memeTime(text) * 1000);
  assert.ok(needed > 12_000);
  game.wait(needed - 1);
  assert.deepEqual(game.at(), ["results", 0]);
  game.wait(1);
  assert.deepEqual(game.at(), ["question", 1]);
  // A long pause between questions is not made shorter.
  game.untilResults();
  assert.equal(game.state().deadline - Date.now(), 5_000);
});

test("pictures get their time, and one stuck phone does not stop the evening", (t) => {
  const game = evening(t, [item(), item()], { photos });
  const ready = (from: (typeof game)["host"]) =>
    from.send("picturesReady", { pin: game.pin, index: game.state().index });
  game.next();
  assert.equal(game.state().phase, "loading");
  assert.equal(game.state().deadline - Date.now(), 20_000);
  game.wait(19_000);
  for (const device of [game.host, ...game.phones]) ready(device);
  assert.deepEqual(game.at(), ["question", 0]);
  game.wait(1_000);
  assert.deepEqual(game.at(), ["question", 0], "the old timer is gone");
  game.wait(19_000);
  game.wait(10);
  game.wait(10);
  game.wait(10_000);
  assert.deepEqual(game.at(), ["loading", 1]);
  ready(game.host);
  ready(game.phones[0]);
  game.wait(20_000);
  assert.deepEqual(game.at(), ["question", 1]);
});

test("without the setting pictures wait for as long as it takes", (t) => {
  const game = evening(t, [item()], { photos, seconds: 0 });
  game.next();
  game.wait(600_000);
  assert.equal(game.state().phase, "loading");
  assert.equal(game.state().deadline, 0);
});

test("only a host sets the pace, in the lobby and within reason", (t) => {
  const game = evening(t, [item(), item()], { seconds: 0 });
  const [ari] = game.phones;
  assert.match(game.control("pace", { seconds: 10 }, ari).error!, /Host only/);
  assert.match(game.pause(true, ari).error!, /Host only/);
  for (const seconds of [1, 4, 61, 7.5, -5, "10", null, undefined, Infinity])
    assert.ok(game.control("pace", { seconds }).error, String(seconds));
  assert.ok(!game.state().auto);
  for (const seconds of [5, 60, 0, 15])
    assert.equal(game.control("pace", { seconds }).error, undefined);
  assert.equal(game.state().auto, 15);
  assert.equal(
    game.host.send("pause", { pin: game.pin }).error,
    "Invalid message",
  );
  game.next();
  assert.match(game.control("pace", { seconds: 5 }).error!, /lobby/);
  assert.equal(game.state().auto, 15);
});

test("ending or closing the game leaves no countdown behind", (t) => {
  for (const how of ["podium", "end"]) {
    const game = evening(t, [item(), item()]);
    game.next();
    game.untilResults();
    assert.equal(game.control(how).error, undefined);
    const { length } = game.host.screen.events;
    game.wait(600_000);
    assert.equal(game.host.screen.events.length, length, how);
    t.mock.timers.reset();
  }
});

test("a failed save without the setting is told to the host who asked, and nobody else", (t) => {
  const save = () => {
    return { status: "not-written" } as const;
  };
  const game = evening(t, [item()], { seconds: 0, save });
  game.next();
  game.untilResults();
  const counts = () =>
    [game.host, ...game.phones].map(({ screen }) => screen.events.length);
  const before = counts();
  assert.match(game.control("next").error!, /Could not save report/);
  assert.deepEqual(counts(), before);
  assert.ok(!game.state().paused && !game.state().problem);
});

test("the question ends a moment after everyone has answered", (t) => {
  const game = evening(t, [item(), item()]);
  const [ari, bo] = game.phones;
  const answer = { index: 0, answer: [0] };
  game.next();
  game.wait(3_000);
  assert.equal(ari.send("vote", answer).error, undefined);
  game.wait(5_000);
  assert.deepEqual(game.at(), ["question", 0], "Bo still has time");
  assert.equal(bo.send("vote", answer).error, undefined);
  // The last one to answer gets to see whether it was right.
  game.wait(999);
  assert.deepEqual(game.at(), ["question", 0]);
  game.wait(1);
  assert.deepEqual(game.at(), ["locked", 0]);
  game.wait(10);
  game.wait(10);
  assert.deepEqual(game.at(), ["results", 0]);
  const { results, participants } = game.state();
  assert.equal(participants, 2);
  // An early end does not change what a fast answer is worth.
  assert.deepEqual(
    results!.map(({ points, elapsedMs }) => [points, elapsedMs]),
    [
      [925, 3_000],
      [800, 8_000],
    ],
  );
  game.wait(10_000);
  assert.deepEqual(game.at(), ["question", 1], "the old timer is gone");
  game.wait(19_999);
  assert.deepEqual(game.at(), ["question", 1], "nobody has answered");
});

test("an answer in the last moment does not make the question longer", (t) => {
  const game = evening(t, [item()]);
  game.next();
  game.wait(19_500);
  game.vote();
  game.wait(499);
  assert.equal(game.state().phase, "question");
  game.wait(1);
  assert.equal(game.state().phase, "locked");
});

test("a host who presses the button decides when the question ends", (t) => {
  const game = evening(t, [item()], { seconds: 0 });
  game.next();
  game.vote();
  game.wait(19_999);
  assert.equal(game.state().phase, "question");
});

test("a button before the early end leaves no timer behind", (t) => {
  const game = evening(t, [item(), item()]);
  game.next();
  game.vote();
  game.next();
  assert.equal(game.state().phase, "locked");
  game.wait(10);
  game.wait(10);
  game.wait(1_000);
  assert.deepEqual(game.at(), ["results", 0]);
});

test("a phone that drops out keeps its chance, but does not hold up a whole evening", (t) => {
  const game = evening(t, [item(), item(), item(), item()]);
  const [ari, bo] = game.phones;
  const vote = () =>
    ari.send("vote", { index: game.state().index, answer: [0] });
  game.next();
  bo.drop();
  vote();
  game.wait(10_000);
  assert.deepEqual(game.at(), ["question", 0], "Bo may come back");
  game.wait(10_000);
  game.wait(10);
  game.wait(10);
  game.wait(10_000);
  // Bo was away for a whole question, so the next one does not wait.
  assert.deepEqual(game.at(), ["question", 1]);
  vote();
  game.wait(1_000);
  assert.deepEqual(game.at(), ["locked", 1]);
  game.wait(10);
  game.wait(10);
  game.wait(10_000);
  // Back again, and waited for like everyone else.
  const back = game.device();
  back.send("join", { pin: game.pin, token: bo.token });
  vote();
  game.wait(10_000);
  assert.deepEqual(game.at(), ["question", 2]);
  back.send("vote", { index: 2, answer: [1] });
  game.wait(1_000);
  assert.deepEqual(game.at(), ["locked", 2]);
  // Someone who only thinks for too long is still there.
  game.wait(10);
  game.wait(10);
  game.wait(10_000);
  vote();
  game.wait(19_999);
  assert.deepEqual(game.at(), ["question", 3]);
});

test("someone who joins late is waited for from then on", (t) => {
  const game = evening(t, [item(), item()]);
  game.next();
  game.phones[0].send("vote", { index: 0, answer: [0] });
  const cleo = game.device();
  cleo.send("join", { pin: game.pin, name: "Cleo" });
  game.phones[1].send("vote", { index: 0, answer: [0] });
  game.wait(5_000);
  assert.deepEqual(game.at(), ["question", 0]);
  cleo.send("vote", { index: 0, answer: [0] });
  game.wait(1_000);
  assert.deepEqual(game.at(), ["locked", 0]);
});

test("a player who lets a question pass is still waited for in the next one", (t) => {
  const game = evening(t, [item(), item()]);
  const [ari] = game.phones;
  const vote = () =>
    ari.send("vote", { index: game.state().index, answer: [0] });
  game.next();
  vote();
  game.untilResults();
  game.wait(10_000);
  vote();
  game.wait(19_999);
  assert.deepEqual(game.at(), ["question", 1], "Bo is there, but thinking");
  game.wait(1);
  assert.deepEqual(game.at(), ["locked", 1]);
});

test("someone who joins just before the early end still gets the time that is left", (t) => {
  const game = evening(t, [item()]);
  game.next();
  game.wait(5_000);
  game.vote();
  game.wait(500);
  const cleo = game.device();
  cleo.send("join", { pin: game.pin, name: "Cleo" });
  game.wait(14_499);
  assert.deepEqual(game.at(), ["question", 0]);
  game.wait(1);
  assert.deepEqual(game.at(), ["locked", 0]);
});

test("with a clock a lost phone keeps its chance until a long time is up", (t) => {
  const game = evening(t, [{ ...item(), seconds: 300 }]);
  const [ari, bo] = game.phones;
  game.next();
  bo.drop();
  ari.send("vote", { index: 0, answer: [0] });
  game.wait(299_999);
  assert.deepEqual(game.at(), ["question", 0]);
  game.wait(1);
  assert.deepEqual(game.at(), ["locked", 0]);
});

test("a phone lost in the last second was not away for the whole question", (t) => {
  const game = evening(t, [item(), item()]);
  const [ari, bo] = game.phones;
  const vote = () =>
    ari.send("vote", { index: game.state().index, answer: [0] });
  game.next();
  vote();
  game.wait(19_000);
  bo.drop();
  game.wait(1_000);
  assert.deepEqual(game.at(), ["locked", 0]);
  game.wait(10);
  game.wait(10);
  game.wait(10_000);
  vote();
  game.wait(19_999);
  assert.deepEqual(game.at(), ["question", 1], "Bo may come back");
});

test("a pause that comes a step too late holds the results, not the pictures", (t) => {
  const game = evening(t, [item(), item()], { photos });
  const [ari] = game.phones;
  game.next();
  assert.equal(game.state().phase, "loading");
  game.pause(true);
  assert.equal(game.state().deadline - Date.now(), 20_000);
  game.wait(20_000);
  assert.deepEqual(game.at(), ["question", 0]);
  ari.send("vote", { index: 0, answer: [0] });
  game.untilResults();
  assert.equal(game.state().paused, true);
  game.wait(600_000);
  assert.deepEqual(game.at(), ["results", 0]);
});
