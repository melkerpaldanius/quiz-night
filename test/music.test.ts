import test from "node:test";
import assert from "node:assert/strict";
import { scoreFor, tuneNames, type Tune } from "../src/music.ts";

const all = Object.keys(tuneNames) as Tune[];

test("a quiz from before there was a choice keeps its tune", () => {
  const question = {
    notes: [262, 330, 392, 523, 494, 392, 330, 294],
    ms: 440,
    volume: 0.08,
    loop: true,
  };
  assert.deepEqual(scoreFor("question"), question);
  assert.deepEqual(scoreFor("question", all[0]), question);
  assert.deepEqual(scoreFor("finished"), {
    notes: [392, 494, 587, 784, 659, 784, 988, 1175],
    ms: 150,
    volume: 0.08,
    loop: false,
  });
});

test("three tunes differ, and each plays quieter and calmer in the lobby", () => {
  assert.equal(all.length, 3);
  assert.equal(new Set(Object.values(tuneNames)).size, 3);
  const heard = all.map((tune) => scoreFor("question", tune)!.notes.join());
  assert.equal(new Set(heard).size, 3);
  for (const tune of all) {
    const lobby = scoreFor("lobby", tune)!;
    const question = scoreFor("question", tune)!;
    assert.ok(lobby.loop && question.loop, tune);
    assert.ok(lobby.volume <= question.volume / 2, tune);
    assert.ok(lobby.ms > question.ms, tune);
    assert.deepEqual(new Set(lobby.notes), new Set(question.notes));
    for (const note of question.notes) assert.ok(note >= 100 && note <= 1000);
  }
});

test("the reveal sounds the same with every tune, and the results are silent", () => {
  assert.deepEqual(scoreFor("card")!.notes, [392, 494, 587, 784]);
  assert.deepEqual(scoreFor("card"), scoreFor("spotlight"));
  for (const phase of [
    "golden",
    "card",
    "locked",
    "spotlight",
    "finished",
  ] as const)
    for (const tune of all)
      assert.deepEqual(scoreFor(phase, tune), scoreFor(phase), phase);
  for (const phase of ["loading", "results"] as const)
    for (const tune of all) assert.equal(scoreFor(phase, tune), undefined);
});
