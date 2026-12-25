import test from "node:test";
import assert from "node:assert/strict";
import { openHeadline, praise, roomVerdict } from "../src/verdicts.ts";
import type { Rank, Result, State } from "../src/types.ts";
import { item } from "./question.ts";

const vote = (points: number, elapsedMs?: number): Result => ({
  answer: [0],
  points,
  elapsedMs,
});
function said(mine: Result, others: Result[] = [], me: Partial<Rank> = {}) {
  const state = {
    results: [mine, ...others],
    me: { name: "Al", score: 0, ...me },
  };
  return praise(state as State, item(), mine);
}

test("speed is praised before streaks and places", () => {
  // item() gives 20 seconds.
  const me = { streak: 5, movement: 2 };
  const slower = vote(600, 9000);
  assert.equal(said(vote(900, 3000), [slower], me), "Fastest correct!");
  assert.equal(said(vote(900, 3000), [vote(900, 3000)], me), "Joint fastest!");
  assert.equal(said(vote(500, 18000), [slower], me), "Just in time!");
  assert.equal(said(vote(950, 2500), [vote(990, 100)], me), "Lightning fast!");
  assert.equal(said(vote(950, 2501), [vote(990, 100)], me), "On a roll!");
});

test("nobody is fastest alone, or ahead of a wrong answer", () => {
  assert.equal(said(vote(800, 8000)), "Nicely played!");
  assert.equal(said(vote(800, 8000), [vote(0, 100)]), "Nicely played!");
});

test("streaks come before places, and both have a lower limit", () => {
  const mine = vote(800);
  assert.equal(said(mine, [], { streak: 3, movement: 1 }), "On a roll!");
  assert.equal(said(mine, [], { streak: 2, movement: 1 }), "Moving up!");
  assert.equal(said(mine, [], { streak: 2, movement: 0 }), "Nicely played!");
  assert.equal(said(mine, [], { movement: -1 }), "Nicely played!");
});

test("an open vote names its winner, a tie or the average", () => {
  const poll = item(3, "poll", []);
  const votes = (...choices: number[]) =>
    choices.map((i) => ({ answer: [i], points: 0 }));
  assert.equal(openHeadline(poll, []), "No votes this time");
  assert.equal(openHeadline(poll, votes(1, 1, 2)), "Option 1");
  assert.equal(openHeadline(poll, votes(0, 2)), "It’s a tie!");
  assert.equal(
    openHeadline(item(0, "rating", []), votes(5, 4, 4)),
    "4.3 out of 5",
  );
  const words = [{ answer: "fun", points: 0 }];
  assert.equal(openHeadline(item(0, "cloud", []), words), "Your words are in!");
});

test("a winner that does not fit as a headline is left to the results", () => {
  const poll = item(2, "poll", []);
  const votes = [{ answer: [0], points: 0 }];
  for (const [text, headline] of [
    ["x".repeat(37), "x".repeat(37)],
    ["x".repeat(38), "Votes are in!"],
    ["", "Votes are in!"],
  ]) {
    poll.options[0].text = text;
    assert.equal(openHeadline(poll, votes), headline);
  }
});

test("the room hears how many were right", () => {
  assert.equal(roomVerdict(0, 0, 4), "No answers this time");
  assert.equal(roomVerdict(4, 4, 4), "Everyone got it!");
  assert.equal(roomVerdict(1, 1, 1), "1 of 1 got it right");
  assert.equal(roomVerdict(3, 0, 4), "That was a tough one!");
  assert.equal(roomVerdict(3, 2, 4), "2 of 4 got it right");
});
