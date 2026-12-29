import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { io } from "socket.io-client";
import { launch } from "../src/server.ts";
import { Store } from "../src/store.ts";
import { points } from "../src/scoring.ts";

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const match = /^--(players|rounds)=(\d+)$/.exec(arg);
    if (!match) throw Error("Use --players=30 and/or --rounds=5");
    return [match[1], Number(match[2])];
  }),
);
const playerCount = args.players ?? 30;
const measuredRounds = args.rounds ?? 5;
if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 100)
  throw Error("--players must be from 2 through 100");
if (
  !Number.isInteger(measuredRounds) ||
  measuredRounds < 1 ||
  measuredRounds > 14
)
  throw Error("--rounds must be from 1 through 14");

const question = {
  type: "single",
  prompt: "Synthetic benchmark question",
  options: [{ text: "Correct" }, { text: "Other" }],
  correct: [0],
  seconds: 20,
};
const quiz = {
  id: "local-latency-benchmark",
  title: "Synthetic local latency benchmark",
  theme: "#204EB0",
  music: false,
  questions: Array.from({ length: measuredRounds + 1 }, () => question),
};

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return (
    Math.round(sorted[Math.ceil(fraction * sorted.length) - 1] * 100) / 100
  );
}

function summary(values) {
  return {
    samples: values.length,
    p50Ms: percentile(values, 0.5),
    p95Ms: percentile(values, 0.95),
    p99Ms: percentile(values, 0.99),
  };
}

function waitForState(socket, index, phase) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("state", receive);
      reject(Error(`Timed out waiting for ${phase} at question ${index}`));
    }, 10_000);
    function receive(state) {
      if (state.index !== index || state.phase !== phase) return;
      clearTimeout(timeout);
      socket.off("state", receive);
      resolve({ state, receivedAt: performance.now() });
    }
    socket.on("state", receive);
  });
}

function connect(url, sockets, auth = {}) {
  const socket = io(url, {
    auth,
    transports: ["websocket"],
    reconnection: false,
  });
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);
  });
}

function acknowledge(socket, event, payload, timeout = 5000) {
  return socket.timeout(timeout).emitWithAck(event, payload);
}

async function joinPlayers(url, pin, sockets) {
  const players = await Promise.all(
    Array.from({ length: playerCount }, async (_, index) => {
      const socket = await connect(url, sockets);
      const name = `Bench ${String(index + 1).padStart(3, "0")}`;
      const reply = await acknowledge(socket, "join", { pin, name });
      assert.ok(reply.token, reply.error);
      return { socket, name };
    }),
  );
  return players;
}

async function deliver(host, hostState, players, index) {
  const received = players.map(({ socket }) =>
    waitForState(socket, index, "question"),
  );
  const start = performance.now();
  const reply = await acknowledge(host, "next", {
    pin: hostState.pin,
    index: hostState.index,
    phase: hostState.phase,
  });
  assert.equal(reply.error, undefined, reply.error);
  return (await Promise.all(received)).map(
    ({ receivedAt }) => receivedAt - start,
  );
}

async function voteAll(players, index) {
  return Promise.all(
    players.map(async ({ socket }) => {
      const start = performance.now();
      const reply = await acknowledge(socket, "vote", { index, answer: [0] });
      assert.equal(reply.error, undefined, reply.error);
      return performance.now() - start;
    }),
  );
}

function checkScores(results, playerCount) {
  assert.equal(
    results.length,
    playerCount,
    "host received one result per player",
  );
  const byName = new Map(results.map((result) => [result.name, result]));
  assert.equal(byName.size, playerCount, "host results contain unique players");
  for (let index = 0; index < playerCount; index++) {
    const name = `Bench ${String(index + 1).padStart(3, "0")}`;
    const result = byName.get(name);
    assert.ok(
      result && result.elapsedMs !== undefined,
      `host result exists for ${name}`,
    );
    assert.deepEqual(
      result.answer,
      [0],
      `intended answer recorded for ${name}`,
    );
    const expected = points(
      question,
      result.answer,
      1 - result.elapsedMs / 20_000,
    );
    assert.equal(
      result.points,
      expected,
      `server score matches elapsed time for ${result.name}`,
    );
  }
}

async function measureRounds(host, hostState, players) {
  const deliverySamples = [];
  const ackSamples = [];
  let completedRounds = 0;
  for (let round = 0; round <= measuredRounds; round++) {
    const delivered = await deliver(host, hostState(), players, round);
    const acks = await voteAll(players, round);
    const results = waitForState(host, round, "results");
    const state = hostState();
    const reveal = await acknowledge(host, "next", {
      pin: state.pin,
      index: state.index,
      phase: state.phase,
    });
    assert.equal(reveal.error, undefined, reveal.error);
    const { state: revealed } = await results;
    checkScores(revealed.results ?? [], playerCount);
    completedRounds++;
    if (round > 0) {
      deliverySamples.push(...delivered);
      ackSamples.push(...acks);
    }
  }
  return { deliverySamples, ackSamples, completedRounds };
}

async function run() {
  const dir = mkdtempSync(join(tmpdir(), "quiz-night-benchmark-"));
  const sockets = [];
  let app;
  try {
    const store = new Store(dir);
    try {
      store.save(quiz);
    } finally {
      store.close();
    }
    app = await launch(dir, 0);
    const host = await connect(app.url, sockets, { token: app.secret });
    let hostState;
    host.on("state", (state) => (hostState = state));
    const startReply = await acknowledge(host, "start", { id: quiz.id });
    assert.ok(startReply.pin, startReply.error);
    hostState = { index: 0, phase: "lobby", pin: startReply.pin };
    const players = await joinPlayers(app.url, startReply.pin, sockets);

    const results = await measureRounds(host, () => hostState, players);
    return {
      schemaVersion: 1,
      scope: "synthetic clients on one local process, loopback WebSocket",
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
      players: playerCount,
      warmupRounds: 1,
      measuredRounds,
      questionDelivery: summary(results.deliverySamples),
      answerAck: summary(results.ackSamples),
      completedRounds: results.completedRounds,
      scoreConsistency:
        "passed: host results match the server scoring rule and reported elapsedMs",
    };
  } finally {
    try {
      sockets.forEach((socket) => socket.disconnect());
      if (app) await app.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

try {
  console.log(JSON.stringify(await run(), null, 2));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
