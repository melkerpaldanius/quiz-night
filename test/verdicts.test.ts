import test from "node:test";
import assert from "node:assert/strict";
import {
  lobbyRules,
  openHeadline,
  playerVerdict,
  popularCount,
  popularHeadline,
  praise,
  roomVerdict,
} from "../src/verdicts.ts";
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

// A closed popular vote in the state that the screens receive.
function closed(correct: number[], ...choices: number[]) {
  const results = choices.map((i) => ({
    answer: [i],
    points: correct.includes(i) ? 1000 : 0,
  }));
  return { q: item(4, "popular", correct), results };
}

test("the shared screen names the most popular answer, a tie or an empty vote", () => {
  const winner = closed([1], 1, 1, 2);
  assert.deepEqual(popularHeadline(winner.q), {
    kicker: "Most votes · 1,000 points",
    title: "Option 1",
  });
  const tie = closed([0, 2], 0, 2);
  assert.deepEqual(popularHeadline(tie.q), {
    kicker: "It’s a tie! · 1,000 points each",
    title: "Option 0 + Option 2",
  });
  assert.deepEqual(popularHeadline(closed([]).q), {
    kicker: "Popular vote",
    title: "No votes this time",
  });
});

test("the room hears how clear the win was", () => {
  assert.equal(popularCount(closed([1], 1, 1, 2).results, 3), "2 of 3 votes");
  assert.equal(
    popularCount(closed([1], 1, 1, 1).results, 3),
    "Everyone agreed!",
  );
  // Someone skipped, so not everyone agreed.
  assert.equal(popularCount(closed([1], 1, 1).results, 3), "2 of 2 votes");
  assert.equal(popularCount(closed([1], 1).results, 1), "1 of 1 vote");
  assert.equal(
    popularCount(closed([0, 2], 0, 2, 0, 2, 1).results, 5),
    "2 votes each",
  );
  assert.equal(popularCount(closed([0, 2], 0, 2).results, 2), "1 vote each");
  assert.equal(popularCount([], 3), "");
});

test("a phone hears about the vote, never about right or wrong", () => {
  const { q, results } = closed([1], 1, 1, 2);
  const state = {
    results,
    index: 0,
    total: 2,
    me: { name: "Al", score: 0, streak: 5, movement: 2 },
  } as unknown as State;
  assert.deepEqual(playerVerdict(state, q, results[0]), {
    kicker: "You read the room!",
    title: "Most votes!",
  });
  assert.deepEqual(playerVerdict(state, q, results[2]), {
    kicker: "Keep going!",
    title: "Outvoted!",
  });
  assert.deepEqual(playerVerdict(state, q, undefined), {
    kicker: "Next one’s yours",
    title: "No vote",
  });
});

test("a phone still hears whether an answer to a scored question was right", () => {
  const state = (index: number) =>
    ({ results: [vote(800)], index, total: 2 }) as unknown as State;
  const said = (mine?: Result, index = 0) =>
    playerVerdict(state(index), item(), mine);
  assert.deepEqual(said(vote(800)), {
    kicker: "Nicely played!",
    title: "Correct!",
  });
  assert.deepEqual(said(vote(0)), {
    kicker: "Keep going!",
    title: "Not quite!",
  });
  assert.deepEqual(said(), { kicker: "Next one’s yours", title: "No answer" });
  assert.deepEqual(said(undefined, 1), {
    kicker: "Round over",
    title: "No answer",
  });
});

test("the lobby says whether speed counts and whether the standings are secret", () => {
  const lobby = (rules: Partial<State> = {}) => lobbyRules(rules as State);
  assert.deepEqual(lobby(), ["Faster answers earn more points."]);
  assert.match(lobby({ speedMode: "wide" }).join(), /1–1,000/);
  assert.match(lobby({ speedMode: "wide", samePoints: true }).join(), /Same points/);
  assert.match(lobby({ speedMode: "wide", untimed: true }).join(), /No time limit/);
  assert.match(lobby({ samePoints: true }).join(), /Same points for everyone/);
  assert.deepEqual(lobby({ untimed: true, samePoints: true }), [
    "No time limit. Same points for everyone.",
  ]);
  assert.equal(lobby({ secret: true }).length, 2);
  assert.match(lobby({ secret: true })[1], /secret until the podium/);
});
