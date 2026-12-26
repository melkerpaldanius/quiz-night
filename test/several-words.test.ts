import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Question } from "../src/types.ts";
import { party, room } from "./room.ts";

// A word cloud that takes more than one word from each player, played against
// the game rules on a clock that only moves when told to.

const cloud = (words?: number): Question => ({
  type: "cloud",
  prompt: "How was your year?",
  options: [],
  correct: [],
  seconds: 20,
  ...(words !== undefined && { words }),
});
const timings = { lockedMs: 10, spotlightMs: 10, allInMs: 1_000 };
type Setup = NonNullable<Parameters<typeof room>[1]>;

function evening(
  t: TestContext,
  questions: Question[],
  names: string[],
  options: Setup = {},
) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const game = party(room(questions, { timings, ...options }), ...names);
  const wait = (ms: number) => t.mock.timers.tick(ms);
  const { phones, host, state } = game;
  const send = (i: number, answer: unknown) =>
    phones[i].send("vote", { index: state().index, answer });
  // From the question to the results.
  function reveal() {
    game.next();
    wait(10);
    wait(10);
    assert.equal(state().phase, "results");
  }
  const answers = () => state().results?.map(({ answer }) => answer);
  function back(i: number) {
    phones[i].drop();
    const phone = game.device();
    phone.send("join", { pin: game.pin, token: phones[i].token });
    return phone;
  }
  return { ...game, host, wait, send, reveal, answers, back };
}

test("a player sends several words as one answer, and counts as one", (t) => {
  const game = evening(t, [cloud(3)], ["Ari", "Bo", "Cy"]);
  game.next();
  assert.equal(game.phones[0].screen.state!.question!.words, 3);
  assert.deepEqual(game.send(0, ["Mint", "Tea", "Ice"]), {
    myCorrect: undefined,
  });
  assert.equal(game.send(0, ["Lime"]).error, "Already voted");
  assert.equal(game.send(1, "mint").error, undefined);
  game.wait(50);
  assert.equal(game.state().count, 2);
  game.reveal();
  assert.equal(game.state().count, 2);
  assert.deepEqual(game.answers(), [["Mint", "Tea", "Ice"], "mint"]);
  assert.equal(game.state().participants, 3);
  game.next();
  const [round] = game.reports[0].rounds;
  assert.equal(round.participants, 3);
  assert.equal(round.question.words, 3);
  assert.deepEqual(round.results, [
    { answer: ["Mint", "Tea", "Ice"], points: 0, name: "Ari" },
    { answer: "mint", points: 0, name: "Bo" },
  ]);
});

test("the server counts the same word once and refuses more words than allowed", (t) => {
  const game = evening(t, [cloud(2)], ["Ari", "Bo"]);
  game.next();
  for (const answer of [["Mint", "Tea", "Ice"], ["Mint", "mint", "MINT"], []])
    assert.equal(game.send(0, answer).error, "Invalid answer");
  // A refused answer does not use up the player's only one.
  assert.equal(game.send(0, ["Mint", " MINT "]).error, undefined);
  assert.equal(game.send(1, ["Tea", "mint"]).error, undefined);
  game.reveal();
  assert.deepEqual(game.answers(), ["Mint", ["Tea", "mint"]]);
});

test("a cloud of single words takes and saves what it always did", (t) => {
  const game = evening(t, [cloud()], ["Ari"]);
  game.next();
  assert.equal("words" in game.phones[0].screen.state!.question!, false);
  for (const answer of [["Mint"], ["Mint", "Tea"]])
    assert.equal(game.send(0, answer).error, "Invalid answer");
  assert.equal(game.send(0, " Mint ").error, undefined);
  game.reveal();
  game.next();
  assert.deepEqual(game.reports[0].rounds[0], {
    question: cloud(),
    results: [{ answer: " Mint ", points: 0, name: "Ari" }],
    participants: 1,
  });
});

test("a question without a time limit ends when everyone has sent their words", (t) => {
  const start = { untimed: true };
  const game = evening(t, [cloud(3)], ["Ari", "Bo"], { start });
  game.next();
  game.wait(600_000);
  game.send(0, ["Mint", "Tea"]);
  game.wait(600_000);
  assert.equal(game.state().phase, "question");
  // One word is enough to be done.
  game.send(1, ["Ice"]);
  game.wait(1_000);
  assert.equal(game.state().phase, "locked");
});

test("a phone that comes back can send all its words, but only once", (t) => {
  const game = evening(t, [cloud(3)], ["Ari", "Bo"]);
  game.next();
  const ari = game.back(0);
  assert.equal(ari.screen.state!.voted, false);
  assert.equal(ari.screen.state!.question!.words, 3);
  const vote = { index: 0, answer: ["Mint", "Tea", "Ice"] };
  assert.equal(ari.send("vote", vote).error, undefined);
  ari.drop();
  const again = game.device();
  again.send("join", { pin: game.pin, token: game.phones[0].token });
  assert.equal(again.screen.state!.voted, true);
  assert.equal(again.send("vote", vote).error, "Already voted");
  // Nobody sees a word before the voting closes, not even its author.
  for (const { screen } of [game.host, game.phones[1], ari, again])
    assert.doesNotMatch(JSON.stringify(screen.events), /mint|tea|ice"/i);
});

test("a skipped question leaves no words behind", (t) => {
  const game = evening(t, [cloud(2), cloud(2)], ["Ari"]);
  game.next();
  game.send(0, ["Mint", "Tea"]);
  assert.equal(game.control("skip").error, undefined);
  assert.equal(game.state().index, 1);
  assert.equal(game.phones[0].screen.state!.voted, false);
  assert.equal(game.send(0, ["Ice", "Lime"]).error, undefined);
  game.reveal();
  game.next();
  assert.deepEqual(game.reports[0].rounds[0].results, []);
  assert.equal(game.reports[0].rounds[0].skipped, true);
});

for (const secret of [true, false])
  test(
    "a hidden word leaves every screen without the player's other words, secret=" +
      secret,
    (t) => {
      const names = ["Ari", "Bo", "Cy", "Di"];
      const game = evening(t, [cloud(3)], names, { quiz: { secret } });
      game.next();
      game.send(0, ["Mint", "Tea", "Ice"]);
      game.send(1, ["Lime", "mint"]);
      game.send(2, "Mint");
      game.reveal();
      const hide = (word: string | null) =>
        assert.equal(game.control("moderate", { word }).error, undefined);
      assert.ok(game.control("moderate", { word: "mint + tea" }).error);
      hide("mint");
      const phones = [game.back(0), game.phones[1], game.phones[2]];
      for (const { screen } of [game.host, ...phones]) {
        const { results, participants } = screen.state!;
        assert.doesNotMatch(JSON.stringify(screen.state), /mint/i);
        assert.deepEqual(
          results!.map(({ answer }) => answer).toSorted(),
          ["Lime", ["Tea", "Ice"]].toSorted(),
        );
        assert.equal(participants, 4);
      }
      // A phone still knows which answer is its own.
      const mine = phones[0].screen.state!.results!.filter(
        ({ name }) => name === "Ari",
      );
      assert.deepEqual(mine, [
        { answer: ["Tea", "Ice"], points: 0, name: "Ari" },
      ]);
      assert.equal(game.state().hasHiddenWords, true);
      hide("ice");
      hide(null);
      assert.equal(game.state().hasHiddenWords, undefined);
      assert.equal(game.state().results!.length, 3);
      assert.equal(game.phones[1].screen.state!.results!.length, 3);
      hide("tea");
      hide("ice");
      game.next();
      assert.deepEqual(
        game.reports[0].rounds[0].results.map((r) => [r.answer, r.hidden]),
        [
          [
            ["Mint", "Tea", "Ice"],
            ["tea", "ice"],
          ],
          [["Lime", "mint"], undefined],
          ["Mint", undefined],
        ],
      );
    },
  );
