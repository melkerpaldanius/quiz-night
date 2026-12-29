import test from "node:test";
import assert from "node:assert/strict";
import {
  forPlayer,
  namesOnly,
  ownResults,
  visibleResults,
  withoutTotal,
} from "../src/secrecy.ts";
import type { State } from "../src/types.ts";

test("names keep their order and lose everything else", () => {
  const ranks = [
    { name: "Bo", score: 5, movement: 1, streak: 2 },
    { name: "Ari", score: 9 },
  ];
  assert.deepEqual(namesOnly(ranks), [
    { name: "Bo", score: 0 },
    { name: "Ari", score: 0 },
  ]);
  assert.deepEqual(withoutTotal(ranks[0]), { name: "Bo", score: 0, streak: 2 });
  assert.deepEqual(withoutTotal(ranks[1]), { name: "Ari", score: 0 });
  // An animal helps to find a name and says nothing about the standings.
  const fox = { name: "Cleo", score: 7, animal: "fox" as const };
  const shown = { name: "Cleo", score: 0, animal: "fox" };
  assert.deepEqual(namesOnly([fox]), [shown]);
  assert.deepEqual(withoutTotal(fox), shown);
});

test("a player's own result stays whole and comes first, the rest say nothing of whom", () => {
  const mine = { name: "Cleo", answer: [0], points: 730, elapsedMs: 9200 };
  const others = [
    { name: "Ari", answer: [1], points: 0, elapsedMs: 100 },
    { name: "Bo", answer: [0], points: 990, elapsedMs: 200 },
  ];
  const hidden = [
    { answer: [0], points: 1 },
    { answer: [1], points: 0 },
  ];
  assert.deepEqual(ownResults([others[0], mine, others[1]], 1), [
    mine,
    ...hidden,
  ]);
  // Someone who did not vote, or came late.
  assert.deepEqual(ownResults([others[1], others[0]]), hidden);
  assert.deepEqual(ownResults([]), []);
});

test("open standings reach the player unchanged", () => {
  const me = { name: "Ari", score: 9, movement: 1 };
  const results = [{ name: "Bo", answer: [0], points: 990 }];
  const state = { ranks: [me], results } as State;
  assert.deepEqual(forPlayer(state, me), { ...state, me });
});

test("with secret standings a player gets a state without totals or names", () => {
  const me = { name: "Ari", score: 900, movement: 1, streak: 1 };
  const mine = { name: "Ari", answer: [0], points: 900 };
  const other = { name: "Bo", answer: [1], points: 0 };
  const state = { secret: true, index: 3, results: [other, mine] } as State;
  assert.deepEqual(forPlayer(state, me, 1), {
    secret: true,
    index: 3,
    results: [mine, { answer: [1], points: 0 }],
    me: { name: "Ari", score: 0, streak: 1 },
  });
  // Before the reveal there are no results to hide.
  const asking = { secret: true, index: 3 } as State;
  assert.equal(forPlayer(asking, me, 1).results, undefined);
});

test("copied results preserve position and moderation before the secret phone view", () => {
  const me = { name: "Ari", score: 9 };
  const hidden = { name: "Bo", answer: "Mint", hidden: true, points: 0 };
  const mine = {
    name: "Ari",
    answer: ["Mint", "Tea"],
    hidden: ["mint"],
    points: 0,
  };
  const unnamed = { answer: ["Mint", "Tea"], hidden: ["mint"], points: 0 };
  const { results, ownIndices } = visibleResults(
    structuredClone([hidden, mine, unnamed]),
  );
  assert.deepEqual(ownIndices, [undefined, 0, undefined]);
  assert.deepEqual(results, [
    { name: "Ari", answer: "Tea", points: 0 },
    { answer: "Tea", points: 0 },
  ]);
  const state = { secret: true, results: structuredClone(results) } as State;
  assert.deepEqual(forPlayer(state, me, ownIndices[1]).results, results);
  assert.deepEqual(forPlayer(state, me, ownIndices[2]).results, [
    { answer: "Tea", points: 0 },
    { answer: "Tea", points: 0 },
  ]);
});
