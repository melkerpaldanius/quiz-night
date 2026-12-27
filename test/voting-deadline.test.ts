import assert from "node:assert/strict";
import test from "node:test";
import { automaticDelay, awayAtLock, canVote, votingDeadline } from "../src/votingDeadline.ts";

test("voting deadline follows clock, completion and lost players", () => {
  const game = {
    untimed: false,
    auto: true,
    deadline: 5000,
    openedAt: 1000,
    answeredAt: 2000,
    players: [{ vote: true, away: false, lostAt: undefined }],
  };
  assert.equal(votingDeadline(game), 3200);
  assert.equal(votingDeadline({ ...game, auto: false }), 5000);
  assert.equal(votingDeadline({ ...game, answeredAt: undefined }), 5000);
  assert.equal(
    votingDeadline({
      ...game,
      players: [{ vote: false, away: false, lostAt: 1800 }],
    }),
    5000,
  );
  assert.equal(
    votingDeadline({
      ...game,
      untimed: true,
      players: [{ vote: false, away: false, lostAt: 1800 }],
    }),
    61800,
  );
  assert.equal(
    votingDeadline({
      ...game,
      untimed: true,
      players: [{ vote: false, away: false, lostAt: undefined }],
    }),
    Infinity,
  );
  assert.equal(
    votingDeadline({
      ...game,
      untimed: true,
      players: [{ vote: false, away: true, lostAt: undefined }],
    }),
    3200,
  );
});

test("voting deadline caps completion and starts lost grace at opening", () => {
  const game = {
    auto: true,
    deadline: 2300,
    openedAt: 1000,
    answeredAt: 2000,
    players: [{ vote: true }],
  };
  assert.equal(votingDeadline(game, { allInMs: 500 }), 2300);
  assert.equal(
    votingDeadline({
      ...game,
      untimed: true,
      players: [{ vote: false, lostAt: 700 }],
    }, { allInMs: 500, lostMs: 2000 }),
    3000,
  );
  assert.equal(votingDeadline(game, { allInMs: 100 }), 2100);
});

test("vote eligibility treats the deadline as exclusive and rejects stale or duplicate votes", () => {
  const state = { phase: "question", index: 3, deadline: 5000, untimed: false };
  assert.equal(canVote(state, 3, 4999, false), "accept");
  assert.equal(canVote(state, 3, 5000, false), "closed");
  assert.equal(canVote(state, 2, 4999, false), "closed");
  assert.equal(
    canVote({ ...state, phase: "results" }, 3, 4999, false),
    "closed",
  );
  assert.equal(canVote(state, 3, 4999, true), "duplicate");
  assert.equal(canVote(state, 3, 5000, true), "closed");
  assert.equal(canVote({ ...state, untimed: true }, 3, 9000, false), "accept");
});

test("lost eligibility uses opening and grace boundaries, while votes stay eligible", () => {
  const voter = { vote: undefined, lostAt: 1000 };
  assert.equal(awayAtLock(voter, 1000, 1001, 60000), true);
  assert.equal(
    awayAtLock({ ...voter, lostAt: 1001 }, 1000, 61000, 60000),
    false,
  );
  assert.equal(
    awayAtLock({ ...voter, lostAt: 1001 }, 1000, 61001, 60000),
    true,
  );
  assert.equal(awayAtLock({ ...voter, vote: {} }, 1000, 61001, 60000), false);
  assert.equal(awayAtLock({ vote: undefined }, 1000, 61001, 60000), false);
});

test("automatic delay accounts for pause, host presence, loading and media", () => {
  const game = {
    auto: 5,
    hasScreen: true,
    phase: "results",
    paused: false,
    mediaSeconds: 8,
  };
  assert.equal(automaticDelay(game), 8000);
  assert.equal(automaticDelay({ ...game, mediaSeconds: 0 }), 5000);
  assert.equal(automaticDelay({ ...game, hasScreen: false }), undefined);
  assert.equal(automaticDelay({ ...game, paused: true }), undefined);
  assert.equal(
    automaticDelay({ ...game, phase: "loading", paused: true }, 12000),
    12000,
  );
  assert.equal(automaticDelay({ ...game, auto: 0 }), undefined);
});
