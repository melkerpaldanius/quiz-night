// Extra independent clients for large room tests. The first 20 play via mobile Chrome.
import assert from "node:assert/strict";
import { io } from "socket.io-client";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  Worker,
  isMainThread,
  workerData,
  parentPort,
} from "node:worker_threads";

// Keep bulk client socket cleanup off the driver that measures server shutdown.
export function loadPlayers(names, startIndex, dir) {
  if (names.length <= startIndex) return createClients(names, startIndex, dir);
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { names, startIndex, dir },
  });
  async function run(action, ...args) {
    const reply = once(worker, "message", {
      signal: AbortSignal.timeout(60000),
    });
    worker.postMessage({ action, args });
    const [{ result, error }] = await reply;
    if (error) throw error;
    return result;
  }
  return {
    join: (...args) => run("join", ...args),
    vote: (...args) => run("vote", ...args),
    results: async (index, scores) => {
      const values = await run("results", index, scores);
      values.forEach((points, i) => (scores[names[startIndex + i]] += points));
      return values;
    },
    podium: (...args) => run("podium", ...args),
    leave: () => run("leave"),
    close() {
      worker.terminate();
    },
  };
}
if (!isMainThread) {
  const clients = createClients(
    workerData.names,
    workerData.startIndex,
    workerData.dir,
  );
  parentPort.on("message", async ({ action, args }) => {
    try {
      parentPort.postMessage({ result: await clients[action](...args) });
    } catch (error) {
      parentPort.postMessage({ error });
    }
  });
}

function createClients(names, startIndex, dir) {
  const pending = new AbortController();
  const script = readFileSync(join(dir, "dist", "app.js"));
  const players = names
    .slice(startIndex)
    .map((name, i) => ({ name, index: i + startIndex }));
  async function wait(player, index, phase) {
    const signal = AbortSignal.timeout(15000);
    while (player.state?.phase !== phase || player.state.index !== index) {
      await once(player.socket, "state", { signal });
    }
    return player.state;
  }
  async function download(url) {
    const response = await fetch(url, {
      signal: AbortSignal.any([pending.signal, AbortSignal.timeout(12000)]),
    });
    assert.equal(response.status, 200);
    return Buffer.from(await response.arrayBuffer());
  }
  return {
    async join(url, pin) {
      const start = performance.now();
      await Promise.all(
        players.map(async (player) => {
          const html = await download(url + "/?pin=" + pin);
          assert.ok(html.includes("<style>") && html.includes('src="/app.js"'));
          const js = await download(url + "/app.js");
          assert.ok(js.equals(script));
          const s = io(url, {
            forceNew: true,
            transports: ["websocket"],
            reconnection: false,
          });
          player.socket = s;
          s.on("state", async (state) => {
            player.state = state;
            if (state.phase === "loading") {
              try {
                for (const path of state.pictures) {
                  const bytes = await download(url + path);
                  assert.ok(bytes.length > 100);
                }
                s.emit("picturesReady", { pin, index: state.index });
              } catch (err) {
                player.error = err;
              }
            }
          });
          const reply = await s
            .timeout(10000)
            .emitWithAck("join", { name: player.name, pin });
          assert.ok(reply.token, reply.error);
        }),
      );
      if (players.length)
        console.log(
          players.length,
          "additional clients downloaded assets and joined in",
          Math.ceil(performance.now() - start),
          "ms",
        );
    },
    async vote(index, steps) {
      await Promise.all(
        players.map(async (player) => {
          const { question: q } = await wait(player, index, "question");
          assert.deepEqual(q.correct, []);
          if (player.error) throw player.error;
          const step = steps[player.index];
          if (step === "-") return;
          const answer =
            q.type === "rating"
              ? [Number(step)]
              : !q.options.length
                ? step
                : Array.from(step, (c) => "ABCD".indexOf(c));
          const reply = await player.socket
            .timeout(8000)
            .emitWithAck("vote", { index, answer });
          assert.equal(reply.error, undefined, player.name);
        }),
      );
    },
    async results(index, scores) {
      return await Promise.all(
        players.map(async (player) => {
          const { me, results } = await wait(player, index, "results");
          const points =
            results.find((r) => r.name === player.name)?.points ?? 0;
          scores[player.name] += points;
          assert.equal(me.score, scores[player.name], player.name);
          return points;
        }),
      );
    },
    async podium(index, scores) {
      await Promise.all(
        players.map(async (player) => {
          const { ranks, me } = await wait(player, index, "finished");
          assert.equal(ranks.length, names.length);
          assert.equal(me.score, scores[player.name]);
        }),
      );
    },
    async leave() {
      const start = performance.now();
      for (const p of players) {
        p.socket.disconnect();
        await delay(45);
      }
      console.log(
        players.length,
        "simulated players left in",
        Math.ceil(performance.now() - start),
        "ms",
      );
    },
    close() {
      pending.abort();
      players.forEach((p) => p.socket?.disconnect());
    },
  };
}
