import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Question } from "../src/types.ts";
import { item } from "./question.ts";
import { party, room } from "./room.ts";

// Other tests bring their own short times. Here the clock runs as it does on a
// real evening, so that nobody can change what players get to see by accident.
type Setup = NonNullable<Parameters<typeof room>[1]>;
const photos = { present: (q: Question) => q, clear() {} };

function evening(t: TestContext, questions: Question[], setup: Setup = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const same = room(questions, { ...setup, timings: "real" });
  const game = party(same, "Ari", "Bo");
  // The screen stays the same until the last moment, and then moves on.
  const lasts = (phase: string, ms: number, next: string) => {
    assert.equal(game.state().phase, phase);
    t.mock.timers.tick(ms - 1);
    assert.equal(game.state().phase, phase, `${phase} is shorter than ${ms}`);
    t.mock.timers.tick(1);
    assert.equal(game.state().phase, next, `${phase} is longer than ${ms}`);
  };
  const vote = (...voters: number[]) =>
    voters.forEach((i) =>
      game.phones[i].send("vote", { index: game.state().index, answer: [0] }),
    );
  return { ...game, lasts, vote };
}

test("a golden question is announced, asked and revealed at a pace people can follow", (t) => {
  const game = evening(t, [{ ...item(), golden: true }]);
  game.next();
  game.lasts("golden", 2_600, "question");
  game.lasts("question", 20_000, "locked");
  game.lasts("locked", 1_450, "spotlight");
  game.lasts("spotlight", 2_400, "results");
});

test("the last player to answer sees the verdict before the question ends", (t) => {
  const game = evening(t, [item()]);
  assert.equal(game.control("pace", { seconds: 5 }).error, undefined);
  game.next();
  game.vote(0, 1);
  game.lasts("question", 1_200, "locked");
  game.lasts("locked", 1_450, "spotlight");
  game.lasts("spotlight", 2_400, "results");
  game.lasts("results", 5_000, "finished");
});

test("pictures get 20 seconds in a game that moves on by itself", (t) => {
  const game = evening(t, [item()], { photos });
  assert.equal(game.control("pace", { seconds: 5 }).error, undefined);
  game.next();
  game.lasts("loading", 20_000, "question");
});

test("a lost phone gets a minute in a game without a time limit", (t) => {
  const game = evening(t, [item()], { start: { untimed: true } });
  game.next();
  game.phones[1].drop();
  game.vote(0);
  game.lasts("question", 60_000, "locked");
});
