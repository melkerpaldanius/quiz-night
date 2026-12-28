import test from "node:test";
import assert from "node:assert/strict";
import { room, party, position } from "./room.ts";
import { item } from "./question.ts";

test("a confirmed asynchronous no-write allows play to continue with the same report key", async () => {
  const keys: string[] = [];
  const rounds: number[] = [];
  const game = party(
    room([item(), item()], {
      save: async (report, key) => {
        keys.push(key);
        rounds.push(report.rounds.length);
        return keys.length === 1
          ? { status: "not-written" }
          : { status: "committed", id: key };
      },
    }),
    "Ari",
  );
  const podium = () =>
    game.host.sendAsync("podium", { pin: game.pin, ...position(game.state()) });
  await game.play();
  assert.match((await podium()).error!, /Check disk space/);
  assert.equal(game.state().phase, "results");
  assert.deepEqual(game.reports, []);
  await game.play();
  assert.deepEqual(await podium(), {});
  assert.equal(game.state().phase, "finished");
  assert.deepEqual(rounds, [1, 2]);
  assert.match(keys[0], /^[a-f0-9-]{36}$/);
  assert.deepEqual(keys, [keys[0], keys[0]]);
  assert.equal(game.reports.length, 1);
});
