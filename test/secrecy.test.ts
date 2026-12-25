import test from "node:test";
import assert from "node:assert/strict";
import {
  forPlayer,
  namesOnly,
  ownResults,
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
  assert.deepEqual(ownResults([others[0], mine, others[1]], mine), [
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
