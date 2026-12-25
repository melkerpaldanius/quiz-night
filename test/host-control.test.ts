import test from "node:test";
import assert from "node:assert/strict";
import { item } from "./question.ts";
import { party, room } from "./room.ts";

// What a host can do beside asking the next question.

const right = [0];
const wrong = [1];

test("ending after round 1 of 3 shows the podium and saves what was played", async () => {
  const game = party(room([item(), item(), item()]), "Ari", "Bo");
  await game.play(right, wrong);
  assert.equal(game.control("podium").error, undefined);
  for (const { screen } of [game.host, ...game.phones]) {
    assert.equal(screen.state!.phase, "finished");
    assert.deepEqual(
      screen.state!.ranks.map(({ name, score }) => [name, score > 0]),
      [
        ["Ari", true],
        ["Bo", false],
      ],
    );
  }
  const [report] = game.reports;
  assert.equal(game.reports.length, 1);
  assert.equal(report.rounds.length, 1);
  assert.equal(report.rounds[0].results.length, 2);
  assert.equal(report.ranks[0].score, report.rounds[0].results[0].points);
  assert.match(game.control("next").error!, /Game over/);
  assert.equal(game.control("end").error, undefined);
});

test("ending in the middle or on the last question saves exactly the rounds so far", async () => {
  for (const played of [2, 3]) {
    const game = party(room([item(), item(), item()]), "Ari");
    for (let i = 0; i < played; i++) await game.play(right);
    assert.equal(game.control("podium").error, undefined);
    assert.deepEqual(
      game.reports.map(({ rounds }) => rounds.length),
      [played],
    );
  }
});

test("a podium needs results: not in the lobby, during a question or in the reveal", async () => {
  const slow = { lockedMs: 10_000, spotlightMs: 10_000 };
  const game = party(room([item(), item()], { timings: slow }), "Ari");
  for (const phase of ["lobby", "question", "locked"]) {
    assert.equal(game.state().phase, phase);
    assert.ok(game.control("podium").error, phase);
    assert.equal(game.state().phase, phase);
    if (phase !== "locked") game.next();
  }
  assert.deepEqual(game.reports, []);
  assert.equal(game.control("end").error, undefined);
});

test("a full disk keeps the results on screen, and a retry saves one report", async () => {
  let full = true;
  const save = () => {
    if (full) throw Error("disk full");
  };
  const game = party(room([item(), item()], { save }), "Ari");
  await game.play(right);
  assert.match(game.control("podium").error!, /Could not save report/);
  assert.equal(game.state().phase, "results");
  // The host can also go on playing.
  await game.play(right);
  full = false;
  assert.equal(game.control("podium").error, undefined);
  assert.deepEqual(
    game.reports.map(({ rounds }) => rounds.length),
    [2],
  );
});

test("two hosts who press at once save one report and never skip a question", async () => {
  for (const second of ["podium", "next", "end"]) {
    const game = party(room([item(), item()]), "Ari");
    const cohost = game.device(true);
    cohost.send("resume", { pin: game.pin });
    await game.play(right);
    const screen = { pin: game.pin, index: 0, phase: "results" };
    assert.equal(game.host.send("podium", screen).error, undefined);
    assert.match(cohost.send(second, screen).error!, /already moved on/);
    assert.equal(game.state().phase, "finished");
    assert.equal(game.reports.length, 1);
  }
});

test("a phone cannot end the evening", async () => {
  const game = party(room([item(), item()]), "Ari");
  await game.play(right);
  assert.match(game.control("podium", {}, game.phones[0]).error!, /Host only/);
  assert.equal(game.state().phase, "results");
});
