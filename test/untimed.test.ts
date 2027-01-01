import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Question } from "../src/types.ts";
import { item } from "./question.ts";
import { party, room } from "./room.ts";

// Games without a time limit, on a clock that only moves when told to.

const timings = {
  goldenMs: 10,
  lockedMs: 10,
  spotlightMs: 10,
  allInMs: 1_000,
  lostMs: 60_000,
};
const day = 24 * 60 * 60 * 1000;

function evening(
  t: TestContext,
  questions: Question[],
  names = ["Ari", "Bo"],
  start: { untimed?: unknown } = { untimed: true },
) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const game = party(room(questions, { timings, start }), ...names);
  const wait = (ms: number) => t.mock.timers.tick(ms);
  const at = () => [game.state().phase, game.state().index];
  const vote = (phone: Pick<(typeof game)["host"], "send">, answer = [0]) =>
    phone.send("vote", { index: game.state().index, answer });
  const reveal = () => {
    wait(10);
    wait(10);
    assert.equal(game.state().phase, "results");
  };
  const back = (i: number) => {
    const phone = game.device();
    const { token } = game.phones[i];
    const reply = phone.send("join", { pin: game.pin, token });
    assert.equal(reply.error, undefined);
    return phone;
  };
  return { ...game, wait, at, vote, reveal, back };
}

test("a question stays open until everyone has answered, and time costs nothing", (t) => {
  const game = evening(t, [item(), item()]);
  const [ari, bo] = game.phones;
  assert.equal(game.state().untimed, true);
  assert.equal(game.state().samePoints, true);
  game.next();
  for (const { screen } of [game.host, ari]) {
    assert.equal(screen.state!.phase, "question");
    assert.equal(screen.state!.deadline, 0);
    assert.equal(screen.state!.untimed, true);
  }
  assert.equal(game.vote(ari).myCorrect, undefined);
  game.wait(day);
  assert.deepEqual(game.at(), ["question", 0]);
  assert.equal(game.vote(bo).myCorrect, undefined);
  game.wait(999);
  assert.deepEqual(game.at(), ["question", 0], "the last answer remains private");
  game.wait(1);
  assert.deepEqual(game.at(), ["locked", 0]);
  game.reveal();
  assert.deepEqual(game.state().results, [
    { answer: [0], points: 1000, name: "Ari" },
    { answer: [0], points: 1000, name: "Bo" },
  ]);
  // The results wait for a host, as in any other game.
  game.wait(day);
  assert.deepEqual(game.at(), ["results", 0]);
  game.next();
  game.wait(day);
  assert.deepEqual(game.at(), ["question", 1]);
});

test("a golden question counts twice, and every contest is settled as usual", (t) => {
  const golden = { ...item(), golden: true };
  const popular = item(2, "popular", []);
  const game = evening(t, [golden, popular]);
  game.next();
  assert.equal(game.state().phase, "golden");
  game.wait(10);
  game.phones.forEach((phone) => game.vote(phone));
  game.wait(1_000);
  game.reveal();
  game.next();
  game.phones.forEach((phone) => game.vote(phone));
  game.wait(1_000);
  game.reveal();
  assert.deepEqual(
    game.phones.map(({ screen }) => screen.state!.me!.score),
    [3000, 3000],
  );
});

test("a host moves on early, with or without answers", (t) => {
  const game = evening(t, [item(), item()]);
  game.next();
  game.vote(game.phones[0]);
  game.next();
  assert.deepEqual(game.at(), ["locked", 0]);
  game.reveal();
  assert.equal(game.state().results!.length, 1);
  assert.equal(game.state().participants, 2);
  game.next();
  game.next();
  assert.deepEqual(game.at(), ["locked", 1]);
  game.reveal();
  assert.deepEqual(game.state().results, []);
  game.next();
  assert.equal(game.state().phase, "finished");
  assert.equal(game.reports[0].rounds.length, 2);
});

test("a lost phone gets a minute to come back, and then the question ends", (t) => {
  const game = evening(t, [item(), item()], ["Ari", "Bo", "Cleo"]);
  const [ari, bo, cleo] = game.phones;
  game.next();
  game.wait(5_000);
  bo.drop();
  game.vote(ari);
  game.wait(20_000);
  game.vote(cleo);
  game.wait(39_999);
  assert.deepEqual(game.at(), ["question", 0]);
  game.wait(1);
  assert.deepEqual(game.at(), ["locked", 0]);
  game.reveal();
  // Gone for a whole question, so nobody waits for Bo in the next one.
  game.next();
  game.vote(ari);
  game.vote(cleo);
  game.wait(1_000);
  assert.deepEqual(game.at(), ["locked", 1]);
});

test("the question ends after a minute when the last one to answer is lost", (t) => {
  const game = evening(t, [item()]);
  const [ari, bo] = game.phones;
  game.next();
  game.vote(ari);
  game.wait(day);
  bo.drop();
  game.wait(59_999);
  assert.deepEqual(game.at(), ["question", 0]);
  game.wait(1);
  assert.deepEqual(game.at(), ["locked", 0]);
});

test("nobody waits longer for a phone that has been gone for a while", (t) => {
  const game = evening(t, [item()], ["Ari", "Bo", "Cleo"]);
  const [ari, bo, cleo] = game.phones;
  // Lost between two questions, so this one never had the phone.
  bo.drop();
  game.wait(10_000);
  game.next();
  game.vote(ari);
  game.wait(day);
  assert.deepEqual(game.at(), ["question", 0], "Cleo is still thinking");
  game.vote(cleo);
  game.wait(999);
  assert.deepEqual(game.at(), ["question", 0]);
  game.wait(1);
  assert.deepEqual(game.at(), ["locked", 0]);
});

test("a phone that comes back in time gets all the time it needs", (t) => {
  const game = evening(t, [item(), item()]);
  const [ari, bo] = game.phones;
  game.next();
  game.vote(ari);
  // The last one everybody waits for loses the connection.
  bo.drop();
  game.wait(59_999);
  const again = game.back(1);
  game.wait(day);
  assert.deepEqual(game.at(), ["question", 0]);
  assert.equal(game.vote(again).myCorrect, undefined);
  game.wait(1_000);
  assert.deepEqual(game.at(), ["locked", 0]);
  game.reveal();
  assert.equal(game.state().results!.length, 2);
});

test("others who come and go do not keep a question open", (t) => {
  const game = evening(t, [item()]);
  const [ari, bo] = game.phones;
  game.next();
  game.vote(ari);
  bo.drop();
  let phone: ReturnType<typeof game.back> | (typeof game.phones)[0] = ari;
  for (let i = 0; i < 5; i++) {
    game.wait(11_999);
    phone.drop();
    phone = game.back(0);
  }
  game.wait(4);
  assert.deepEqual(game.at(), ["question", 0]);
  game.wait(1);
  assert.deepEqual(game.at(), ["locked", 0]);
});

test("a second tab keeps a player connected", (t) => {
  const game = evening(t, [item()]);
  const [ari, bo] = game.phones;
  const tab = game.back(1);
  game.next();
  game.vote(ari);
  bo.drop();
  game.wait(day);
  assert.deepEqual(game.at(), ["question", 0]);
  game.vote(tab);
  game.wait(1_000);
  assert.deepEqual(game.at(), ["locked", 0]);
});

test("a phone that takes over another player's place leaves its own", (t) => {
  const game = evening(t, [item()]);
  const [ari, bo] = game.phones;
  game.next();
  game.vote(ari);
  // Bo's phone now shows Ari, so nobody can answer for Bo.
  assert.equal(
    bo.send("join", { pin: game.pin, token: ari.token }).error,
    undefined,
  );
  game.wait(59_999);
  assert.deepEqual(game.at(), ["question", 0]);
  game.wait(1);
  assert.deepEqual(game.at(), ["locked", 0]);
});

test("a question that nobody has answered never ends by itself", (t) => {
  const game = evening(t, [item(), item()]);
  game.next();
  // The answers to the question before do not count.
  game.phones.forEach((phone) => game.vote(phone));
  game.wait(1_000);
  game.reveal();
  game.next();
  game.phones.forEach((phone) => phone.drop());
  game.wait(day);
  assert.deepEqual(game.at(), ["question", 1]);
  const ari = game.back(0);
  game.wait(day);
  assert.deepEqual(game.at(), ["question", 1]);
  game.vote(ari);
  game.wait(1_000);
  assert.deepEqual(game.at(), ["locked", 1]);
});

test("a late player gets to answer, even when everyone else just has", (t) => {
  const game = evening(t, [item()]);
  game.next();
  game.phones.forEach((phone) => game.vote(phone));
  game.wait(500);
  const cleo = game.device();
  const joined = cleo.send("join", { pin: game.pin, name: "Cleo" });
  assert.equal(joined.error, undefined);
  game.wait(day);
  assert.deepEqual(game.at(), ["question", 0]);
  assert.equal(game.vote(cleo).myCorrect, undefined);
  game.wait(1_000);
  assert.deepEqual(game.at(), ["locked", 0]);
});

test("a game without a time limit can run by itself as well", (t) => {
  const game = evening(t, [item(), item()]);
  assert.equal(game.control("pace", { seconds: 5 }).error, undefined);
  game.next();
  for (const index of [0, 1]) {
    game.wait(day);
    assert.deepEqual(game.at(), ["question", index]);
    game.phones.forEach((phone) => game.vote(phone));
    game.wait(1_000);
    game.reveal();
    assert.equal(game.state().deadline - Date.now(), 5_000);
    game.wait(5_000);
  }
  assert.equal(game.state().phase, "finished");
  assert.equal(game.reports.length, 1);
});

test("a game has a clock unless the host asks for none", (t) => {
  for (const untimed of [undefined, false, "yes", 1]) {
    const game = evening(t, [item()], ["Ari", "Bo"], { untimed });
    assert.ok(!game.state().untimed && !game.state().samePoints);
    game.next();
    assert.equal(game.state().deadline - Date.now(), 20_000);
    game.wait(10_000);
    game.phones.forEach((phone) => game.vote(phone));
    game.wait(9_999);
    assert.equal(game.state().phase, "question", "a host reveals the answers");
    game.wait(1);
    game.reveal();
    const [result] = game.state().results!;
    assert.deepEqual([result.points, result.elapsedMs], [750, 10_000]);
    t.mock.timers.reset();
  }
});

// When a phone was lost decides how long the next question waits for it.
for (const [when, wait] of [
  ["in the lobby, a day before the question", 60_000],
  ["in the results, a day before the question", 60_000],
  ["a moment before the host revealed the answers", 60_000],
  ["for a whole question", 1_000],
  ["for a minute of a longer question", 1_000],
] as const)
  test(`a phone lost ${when} is waited for ${wait / 1000} s`, (t) => {
    const game = evening(t, [item(), item()]);
    const [ari, bo] = game.phones;
    const lobby = when.includes("lobby");
    if (when.includes("whole")) bo.drop();
    if (!lobby) {
      game.next();
      game.wait(5_000);
      if (when.includes("minute of")) bo.drop();
      if (when.includes("results")) game.vote(bo);
      game.wait(60_000);
      if (when.includes("moment")) bo.drop();
      game.next();
      game.reveal();
      if (when.includes("results")) bo.drop();
    } else bo.drop();
    if (!when.includes("moment")) game.wait(day);
    game.next();
    game.vote(ari);
    game.wait(wait - 1);
    assert.deepEqual(game.at(), ["question", lobby ? 0 : 1]);
    game.wait(1);
    assert.deepEqual(game.at(), ["locked", lobby ? 0 : 1]);
  });

test("a phone that wakes up when the question opens gets to answer it", (t) => {
  const game = evening(t, [item()], ["Ari", "Bo", "Cleo"]);
  const [ari, bo, cleo] = game.phones;
  bo.drop();
  cleo.drop();
  game.wait(day);
  game.next();
  game.wait(2_000);
  game.vote(ari);
  game.wait(5_000);
  assert.equal(game.vote(game.back(1)).myCorrect, undefined);
  // Back again, so there is no hurry any more.
  const again = game.back(2);
  game.wait(day);
  assert.equal(game.vote(again).myCorrect, undefined);
});

test("a player who has answered and then drops is not away", (t) => {
  const game = evening(t, [item(), item()]);
  const [ari, bo] = game.phones;
  bo.drop();
  const back = game.back(1);
  game.next();
  game.vote(back);
  back.drop();
  game.wait(day);
  game.vote(ari);
  game.wait(1_000);
  game.reveal();
  game.next();
  game.vote(ari);
  game.wait(59_999);
  assert.deepEqual(game.at(), ["question", 1]);
});
