import { localPrincipal } from "../src/identity.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io, type Socket } from "socket.io-client";
import type { Quiz, State, Report } from "../src/types.ts";
import { createRoom, games } from "../src/game.ts";
import type { LiveReportWriter } from "../src/liveReport.ts";
import { localReportWriter } from "../src/liveReportStorage.ts";
import { item } from "./question.ts";
import { breakdown, place } from "../src/scoring.ts";

const quiz: Quiz = {
  id: "1",
  title: "Night",
  theme: "dark",
  music: true,
  questions: Array.from({ length: 15 }, (_, i) => item((i % 3) + 2)),
};

function clientFactory(port: number, clients: Socket[]) {
  return async function connect(
    host = false,
    transport: "websocket" | "polling" = "websocket",
  ) {
    const client = io("http://127.0.0.1:" + port, {
      auth: { host },
      transports: [transport],
    });
    clients.push(client);
    client.on("state", ({ pin, phase, index }: State) =>
      seen.set(client, { pin, phase, index }),
    );
    await new Promise<void>((resolve) => client.once("connect", resolve));
    return client;
  };
}

async function setup(
  t: test.TestContext,
  current: Quiz = quiz,
  writes: boolean | LiveReportWriter = false,
  photos?: Parameters<typeof games>[3],
  timings = { lockedMs: 2, spotlightMs: 2 },
) {
  const http = createServer();
  const server = new Server(http);
  const reports: Report[] = [];
  server.use((s, next) => {
    s.data.principal = localPrincipal(s.handshake.auth.host === true);
    next();
  });
  games(
    server,
    (id) => {
      if (id === "missing-photo") throw Error("ENOENT /path/to/file");
      return id === current.id ? current : undefined;
    },
    typeof writes === "function"
      ? writes
      : (r, key) => {
          if (writes) {
            writes = false;
            return { status: "not-written" };
          }
          reports.push(r);
          return { status: "committed", id: key };
        },
    photos,
    timings,
  );
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const clients: Socket[] = [];
  t.after(async () => {
    clients.forEach((c) => c.disconnect());
    if (http.listening) await server.close();
  });
  const connect = clientFactory(address.port, clients);
  const host = await connect(true),
    a = await connect(),
    b = await connect();
  const { pin } = await send(host, "start", { id: current.id });
  assert.match(pin, /^\d{6}$/);
  const { token } = await send(a, "join", { pin, name: "Al" });
  assert.ok(token);
  assert.equal((await send(b, "join", { pin, name: "Bea" })).error, undefined);
  return { host, a, b, connect, pin, token, reports, server };
}
const seen = new WeakMap<Socket, Pick<State, "pin" | "phase" | "index">>();
const send = (client: Socket, event: string, payload?: object) =>
  client.timeout(2000).emitWithAck(event, payload ?? seen.get(client) ?? {});
async function state(client: Socket, phase: State["phase"]): Promise<State> {
  return new Promise((resolve) => {
    const receive = (s: State) => {
      if (s.phase !== phase) return;
      client.off("state", receive);
      resolve(s);
    };
    client.on("state", receive);
  });
}

test(
  "15 rounds, player identity, concealed answers, images, scores and report",
  { timeout: 10000 },
  async (t) => {
    const { host, a, b, connect, pin, token, reports } = await setup(t);
    assert.ok((await send(b, "next")).error);
    assert.ok((await send(b, "end")).error);
    assert.ok((await send(b, "resume", { pin })).error);
    const other = await connect();
    assert.ok((await send(other, "join", { pin, name: "AL" })).error);
    assert.ok(
      (await send(other, "join", { pin, name: "Al", token: "fake" })).error,
    );
    let player = a;
    for (let index = 0; index < 15; index++) {
      const opening = state(player, "question");
      await send(host, "next");
      const q = (await opening).question!;
      assert.deepEqual(q, { ...quiz.questions[index], correct: [] });
      assert.ok(
        (await send(player, "vote", { index: index - 1, answer: [0] })).error,
      );
      assert.ok(
        (await send(player, "vote", { index, answer: [q.options.length] }))
          .error,
      );
      assert.equal(
        (await send(player, "vote", { index, answer: [0] })).error,
        undefined,
      );
      if (index === 1) {
        player.disconnect();
        player = await connect();
        const restored = state(player, "question");
        await send(player, "join", { pin, name: "Al", token });
        assert.equal((await restored).voted, true);
      }
      assert.ok((await send(player, "vote", { index, answer: [0] })).error);
      assert.equal(
        (await send(b, "vote", { index, answer: [1] })).error,
        undefined,
      );
      const reveal = state(b, "results");
      await send(host, "next");
      const s = await reveal;
      assert.equal(s.ranks[0].name, "Al");
      assert.equal(s.ranks[1].score, 0);
      assert.equal(s.results!.length, 2);
      assert.ok((await send(b, "vote", { index, answer: [0] })).error);
    }
    const finished = state(host, "finished");
    await send(host, "next");
    assert.ok((await finished).ranks[0].score >= 7500);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].rounds.length, 15);
    await send(host, "end");
  },
);

test(
  "timeout closes voting and anonymous answers are never attributed",
  { timeout: 5000 },
  async (t) => {
    const { host, a, b, reports } = await setup(t, {
      ...quiz,
      questions: [{ ...item(2, "anonymous", []), seconds: 0.3 }],
    });
    const reveal = state(host, "results");
    const locked = state(a, "locked");
    const spotlight = state(a, "spotlight");
    await send(host, "next");
    await send(a, "vote", { index: 0, answer: [1] });
    assert.equal((await locked).myCorrect, undefined);
    assert.deepEqual((await spotlight).results, [{ answer: [1], points: 0 }]);
    assert.deepEqual((await reveal).results, [{ answer: [1], points: 0 }]);
    assert.ok(
      (await send(host, "next", { ...seen.get(host), phase: "question" }))
        .error,
    );
    assert.equal(reports.length, 0);
    assert.ok((await send(b, "vote", { index: 0, answer: [0] })).error);
    await send(host, "next");
    assert.deepEqual(reports[0].rounds[0].results, [
      { answer: [1], points: 0 },
    ]);
  },
);

async function joinPhones(
  connect: () => Promise<Socket>,
  pin: string,
  count: number,
) {
  return Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const socket = await connect();
      const name = "Phone " + i;
      const { token } = await send(socket, "join", { name, pin });
      assert.ok(token);
      return { socket, token, name };
    }),
  );
}

test(
  "100 Socket.IO voters, one simultaneous round on loopback",
  { timeout: 20000 },
  async (t) => {
    const { host, a, b, pin, connect } = await setup(t);
    assert.ok((await send(a, "active")).error);
    assert.equal((await send(host, "active")).pin, pin);
    const joiners = await joinPhones(connect, pin, 98);
    const voters = [a, b, ...joiners.map((p) => p.socket)];
    const ready = Promise.all(voters.map((s) => state(s, "question")));
    await send(host, "next");
    await ready;
    const start = performance.now();
    const acks = await Promise.all(
      voters.map((s) => send(s, "vote", { index: 0, answer: [0] })),
    );
    const elapsed = Math.ceil(performance.now() - start);
    for (const ack of acks) assert.equal(ack.error, undefined);
    const done = Promise.all(voters.map((s) => state(s, "results")));
    await send(host, "next");
    for (const s of await done) assert.equal(s.count, 100);
    t.diagnostic(
      "100 concurrent loopback votes acknowledged in " + elapsed + " ms",
    );
    await send(host, "end");
  },
);

test(
  "a vote updates progress without resending photos",
  { timeout: 5000 },
  async (t) => {
    const { host, a } = await setup(t);
    const opening = state(a, "question");
    await send(host, "next");
    await opening;
    const progress = new Promise((resolve) => a.once("progress", resolve));
    await send(a, "vote", { index: 0, answer: [0] });
    assert.deepEqual(await progress, {
      count: 1,
      voted: true,
      myCorrect: true,
    });
    await send(host, "end");
  },
);

test(
  "host actions match the exact screen, even with two hosts",
  { timeout: 5000 },
  async (t) => {
    const { host, connect, pin, a } = await setup(t);
    const other = await connect(true);
    assert.equal((await send(other, "resume", { pin })).pin, pin);
    const lobby = { pin, index: 0, phase: "lobby" };
    for (const invalid of [
      {},
      { ...lobby, pin: "wrong" },
      { ...lobby, index: 1 },
      { ...lobby, phase: "question" },
    ]) {
      assert.ok((await send(host, "next", invalid)).error);
      assert.ok((await send(host, "end", invalid)).error);
    }
    assert.ok((await send(other, "start", { id: quiz.id })).error);
    const advances = await Promise.all([
      send(host, "next", lobby),
      send(other, "next", lobby),
    ]);
    assert.equal(advances.filter((reply) => reply.error).length, 1);
    assert.ok((await send(other, "end", lobby)).error);
    assert.ok(!(await send(a, "vote", { index: 0, answer: [0] })).error);
    await send(host, "end", { pin, index: 0, phase: "question" });
    const problem = await send(host, "start", { id: "missing-photo" });
    assert.match(problem.error, /photo/i);
    assert.doesNotMatch(problem.error, /path/);
    assert.ok((await send(host, "start", { id: quiz.id })).pin);
  },
);

async function joinDuring(
  socket: Socket,
  phase: State["phase"],
  credentials: { pin: string } & ({ name: string } | { token: string }),
) {
  const snapshot = state(socket, phase);
  const reply = await send(socket, "join", credentials);
  assert.equal(reply.error, undefined);
  assert.ok(reply.token);
  return snapshot;
}

test(
  "reconnect and resume target only one socket, new arrivals get photos while the room gets ranks",
  { timeout: 5000 },
  async (t) => {
    const { host, a, b, pin, token, connect } = await setup(t);
    const opening = state(b, "question");
    await send(host, "next");
    await opening;
    const broadcasts: State[] = [];
    b.on("state", (s) => broadcasts.push(s));
    await send(a, "vote", { index: 0, answer: [0] });
    a.disconnect();
    const restored = await connect();
    const snapshot = await joinDuring(restored, "question", { pin, token });
    assert.equal(snapshot.voted, true);
    assert.equal(snapshot.myCorrect, true);
    assert.ok(!("myAnswer" in snapshot));
    assert.deepEqual(snapshot.question?.correct, []);
    assert.equal(snapshot.results, undefined);
    assert.equal(snapshot.me?.score, 0);
    const cohost = await connect(true);
    const current = state(cohost, "question");
    await send(cohost, "resume", { pin });
    assert.equal((await current).count, 1);
    const newcomer = await connect();
    const joined = state(newcomer, "question");
    const update = new Promise((resolve) =>
      b.on("progress", (s) => {
        if (s.ranks) resolve(s.ranks.length);
      }),
    );
    const retry = { pin, name: "Cat", joinKey: "a".repeat(32) };
    const first = await send(newcomer, "join", retry);
    assert.ok(first.token);
    assert.equal((await joined).question?.image, quiz.questions[0].image);
    newcomer.disconnect();
    const retrying = await connect();
    assert.equal((await send(retrying, "join", retry)).token, first.token);
    assert.equal((await send(retrying, "join", retry)).token, first.token);
    assert.ok(
      (
        await send(await connect(), "join", {
          ...retry,
          joinKey: "b".repeat(32),
        })
      ).error,
    );
    assert.equal(await update, 3);
    assert.deepEqual(broadcasts, []);
    await send(host, "end");
  },
);

test(
  "round attendance stays frozen and report save can be retried after reconnect",
  { timeout: 5000 },
  async (t) => {
    const { host, pin, connect, reports } = await setup(
      t,
      { ...quiz, questions: [item()] },
      true,
    );
    await send(host, "next");
    const shown = state(host, "results");
    await send(host, "next");
    assert.equal((await shown).participants, 2);
    const spectator = await connect();
    const late = state(spectator, "results");
    await send(spectator, "join", { pin, name: "Late" });
    assert.equal((await late).participants, 2);
    assert.match((await send(host, "next")).error, /save report/i);
    assert.equal(reports.length, 0);
    host.disconnect();
    const returning = await connect(true);
    const restored = state(returning, "results");
    await send(returning, "resume", { pin });
    assert.equal((await restored).participants, 2);
    const results = seen.get(returning);
    assert.ok(!(await send(returning, "next")).error);
    assert.ok((await send(returning, "next", results)).error);
    assert.ok(
      (await send(await connect(), "join", { pin, name: "Too late" })).error,
    );
    assert.equal(reports.length, 1);
    assert.equal(reports[0].rounds[0].participants, 2);
  },
);

function loseFirstReportAcknowledgment(t: test.TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE reports(body TEXT)");
  const persist = localReportWriter(db, { encode: JSON.stringify });
  const held = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const keys: string[] = [];
  const save: LiveReportWriter = async (report, key) => {
    keys.push(key);
    const outcome = persist(report, key);
    assert.deepEqual(outcome, { status: "committed", id: key });
    if (keys.length === 1) {
      entered.resolve();
      await held.promise;
      throw Error("acknowledgment lost after commit");
    }
    return outcome;
  };
  const count = () => db.prepare("SELECT count(*) AS n FROM reports").get()?.n;
  return { save, keys, entered: entered.promise, release: held.resolve, count };
}

test(
  "two connected hosts share a pending write and retry a committed report after a lost acknowledgment",
  { timeout: 5000 },
  async (t) => {
    const pending = loseFirstReportAcknowledgment(t);
    const { host, a, pin, token, connect } = await setup(
      t,
      { ...quiz, questions: [item()] },
      pending.save,
    );
    await send(host, "next");
    const results = state(host, "results");
    await send(host, "next");
    await results;
    const first = send(host, "next");
    await pending.entered;

    const otherHost = await connect(true);
    await send(otherHost, "resume", { pin });
    a.disconnect();
    const returning = await connect();
    await send(returning, "join", { pin, token });
    assert.equal(seen.get(returning)?.phase, "results");
    const second = send(otherHost, "podium");
    assert.match(
      (await send(otherHost, "end", { pin, confirmed: true })).error,
      /being saved/,
    );
    assert.match(
      (await send(await connect(), "join", { pin, name: "Late" })).error,
      /being saved/,
    );
    assert.equal(seen.get(returning)?.phase, "results");
    assert.equal(pending.keys.length, 1);

    pending.release();
    for (const ack of await Promise.all([first, second]))
      assert.match(ack.error, /Retry to confirm/);
    assert.equal(seen.get(otherHost)?.phase, "results");
    assert.match(
      (await send(otherHost, "end", { pin, confirmed: true })).error,
      /being saved/,
    );
    const finished = state(returning, "finished");
    assert.deepEqual(await send(otherHost, "next"), {});
    await finished;
    assert.deepEqual(pending.keys, [pending.keys[0], pending.keys[0]]);
    assert.equal(pending.count(), 1);
  },
);

test(
  "render photos once per question before starting the timer, keep originals in the saved report and clear on exit",
  { timeout: 5000 },
  async (t) => {
    let renders = 0,
      clears = 0;
    const q = item();
    const { host, reports } = await setup(
      t,
      { ...quiz, questions: [q] },
      false,
      {
        present(question) {
          renders++;
          return { ...question, image: "/live/image" };
        },
        clear() {
          clears++;
        },
      },
    );
    const preparing = state(host, "loading");
    const opening = state(host, "question");
    await send(host, "next");
    const loading = await preparing;
    assert.equal(loading.question, undefined);
    assert.equal(loading.waiting, 3);
    await send(host, "next");
    const visible = await opening;
    assert.equal(visible.question?.image, "/live/image");
    assert.deepEqual(visible.question?.correct, []);
    const reveal = state(host, "results");
    await send(host, "next");
    assert.equal((await reveal).question?.image, "/live/image");
    assert.equal(renders, 1);
    await send(host, "next");
    assert.deepEqual(reports[0].rounds[0].question, q);
    await send(host, "end");
    assert.equal(clears, 1);
  },
);

test(
  "invalid reconnect credentials never register a new participant",
  { timeout: 5000 },
  async (t) => {
    const { host, connect, pin } = await setup(t);
    const client = await connect();
    for (const token of [null, false, [], 123, {}, "", "unknown"]) {
      const ack = await send(client, "join", { pin, name: "Unknown", token });
      assert.ok(ack.error, JSON.stringify(token));
    }
    for (const invalid of [
      [],
      {},
      { pin },
      { pin, name: 42 },
      { pin, name: "  " },
      { pin, name: "New", joinKey: 123 },
    ]) {
      assert.ok((await send(client, "join", invalid)).error);
    }
    const opening = state(host, "question");
    await send(host, "next");
    assert.equal((await opening).ranks.length, 2);
    await send(host, "end");
  },
);

test(
  "server shutdown frees the current round and its live photos",
  { timeout: 5000 },
  async (t) => {
    let clears = 0;
    const { host, server, reports } = await setup(t, quiz, false, {
      present: (q) => q,
      clear() {
        clears++;
      },
    });
    await send(host, "next");
    await server.close();
    assert.equal(clears, 1);
    assert.deepEqual(reports, []);
  },
);

test(
  "a player cannot change authorship, vote twice through two tabs, or perform host actions",
  { timeout: 5000 },
  async (t) => {
    const { host, a, b, connect, pin, token } = await setup(t);
    const other = await connect();
    assert.equal((await send(other, "join", { pin, token })).token, token);
    const stage = { pin, index: 0, phase: "lobby" };
    for (const event of ["next", "end", "resume", "active", "start"]) {
      assert.ok(
        (await send(other, event, { ...stage, host: true, id: quiz.id })).error,
      );
    }
    await send(host, "next");
    const vote = {
      index: 0,
      answer: [0],
      name: "Bea",
      points: 1_000_000,
      score: 1_000_000,
    };
    assert.ok((await send(host, "vote", vote)).error);
    assert.ok((await send(await connect(), "vote", vote)).error);
    const replies = await Promise.all([
      send(a, "vote", vote),
      send(other, "vote", vote),
    ]);
    assert.equal(replies.filter((r) => r.error).length, 1);
    const shown = state(b, "results");
    await send(host, "next");
    const result = await shown;
    assert.equal(result.count, 1);
    assert.equal(result.results![0].name, "Al");
    assert.ok(result.results![0].points <= 1000);
    assert.equal(result.me!.score, 0);
    await send(host, "end");
  },
);

test(
  "finished players can recover their scores until close, then neither tokens nor host actions transfer to a new room",
  { timeout: 5000 },
  async (t) => {
    const { host, a, b, pin, token, reports, connect } = await setup(t, {
      ...quiz,
      questions: [item()],
    });
    await send(host, "next");
    await send(a, "vote", { index: 0, answer: [0] });
    a.disconnect();
    const ready = state(host, "results");
    await send(host, "next");
    await ready;
    await send(host, "next");
    const tab = await connect();
    const restored = state(tab, "finished");
    await send(tab, "join", { pin, token });
    assert.equal((await restored).me!.score, reports[0].ranks[0].score);
    assert.ok((await send(tab, "vote", { index: 0, answer: [1] })).error);
    const closed = Promise.all(
      [b, tab].map(
        (c) => new Promise((resolve) => c.once("closed", () => resolve(true))),
      ),
    );
    const last = seen.get(host);
    await send(host, "end");
    await closed;
    assert.ok((await send(tab, "join", { pin, token })).error);
    const newLobby = state(host, "lobby");
    const next = await send(host, "start", { id: quiz.id });
    assert.deepEqual((await newLobby).ranks, []);
    assert.ok((await send(tab, "join", { pin: next.pin, token })).error);
    assert.ok((await send(host, "end", last)).error);
    assert.ok((await send(host, "next", last)).error);
    await send(host, "end");
    assert.equal(reports.length, 1);
  },
);

async function growFromSolo(
  host: Socket,
  solo: Socket,
  connect: () => Promise<Socket>,
  opening: State,
  size: number,
) {
  const users = await Promise.all(
    Array.from({ length: size - 1 }, () => connect()),
  );
  let extraStates = 0;
  solo.on("state", () => extraStates++);
  const progress = new Promise<void>((resolve) => {
    function receive(s: Pick<State, "ranks">) {
      if (s.ranks?.length !== size) return;
      host.off("progress", receive);
      resolve();
    }
    host.on("progress", receive);
  });
  const snapshots = await Promise.all(
    users.map((socket, i) =>
      joinDuring(socket, "question", { pin: opening.pin, name: "New " + i }),
    ),
  );
  await progress;
  assert.equal(extraStates, 0);
  for (const snapshot of snapshots) assert.equal(snapshot.index, opening.index);
  const observed = [opening, ...snapshots].map((s) => s.ranks.length);
  assert.deepEqual(
    observed.toSorted((a, b) => a - b),
    Array.from({ length: size }, (_, i) => i + 1),
  );
  return [solo, ...users];
}

test(
  "zero votes, then a room growing through 1–100 participants, exact multi-select and tied places",
  { timeout: 20000 },
  async (t) => {
    const q = item(4, "multi", [1, 3]);
    const { host, connect, reports } = await setup(t, {
      ...quiz,
      questions: [q, q],
    });
    await send(host, "end");
    const lobby = state(host, "lobby");
    const { pin } = await send(host, "start", { id: quiz.id });
    const empty = await lobby;
    assert.equal(empty.ranks.length, 0);
    const solo = await connect();
    await send(solo, "join", { pin, name: "Solo" });
    const skipped = await playRound(host, 0, []);
    assert.deepEqual(breakdown(q, skipped.results!, skipped.participants!), {
      correct: 0,
      wrong: 0,
      skipped: 1,
    });
    const opening = state(solo, "question");
    await send(host, "next");
    const second = await opening;
    assert.equal(second.index, 1);
    assert.equal(second.ranks.length, 1);
    const voters = await growFromSolo(host, solo, connect, second, 100);
    const answers = [[3, 1], [1], [0, 1, 3], [0, 2]];
    const responses = await Promise.all(
      voters.map((client, i) =>
        send(client, "vote", { index: 1, answer: answers[Math.min(i, 3)] }),
      ),
    );
    assert.ok(responses.every((r) => !r.error));
    // The host and the last phone can receive the results in either order.
    const hostResults = state(host, "results");
    const done = Promise.all(voters.map((socket) => state(socket, "results")));
    await send(host, "next");
    for (const s of await done) {
      assert.equal(s.count, 100);
      assert.equal(s.participants, 100);
      assert.deepEqual(breakdown(q, s.results!, s.participants!), {
        correct: 1,
        wrong: 99,
        skipped: 0,
      });
      assert.equal(place(s.ranks, s.me!.score), s.me!.name === "Solo" ? 1 : 2);
    }
    await hostResults;
    assert.equal((await send(host, "next")).error, undefined);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].rounds[0].participants, 1);
    assert.equal(reports[0].rounds[1].participants, 100);
    assert.equal(reports[0].ranks.length, 100);
    await send(host, "end");
  },
);

test(
  "missing or extra message arguments receive errors without stalling a player",
  { timeout: 5000 },
  async (t) => {
    const { host, pin, connect } = await setup(t);
    const player = await connect();
    for (const args of [[], [{ pin, name: "Guest" }, true], [null]]) {
      const reply = await player.timeout(1000).emitWithAck("join", ...args);
      assert.ok(reply.error);
    }
    assert.ok((await send(player, "join", { pin, name: "Guest" })).token);
    await send(host, "end");
  },
);

test(
  "photo readiness progresses with and without acknowledgements",
  { timeout: 5000 },
  async (t) => {
    const { a, b, host, pin } = await setup(t, quiz, false, {
      present: (q) => ({ ...q, image: "/photos/test" }),
      clear() {},
    });
    const preparing = state(host, "loading");
    await send(host, "next");
    assert.equal((await preparing).waiting, 3);

    const first = new Promise<{ waiting: number }>((resolve) =>
      host.once("progress", resolve),
    );
    assert.equal(
      await host.timeout(2000).emitWithAck("picturesReady", { pin, index: 0 }),
      undefined,
    );
    assert.equal((await first).waiting, 2);

    const second = new Promise<{ waiting: number }>((resolve) =>
      host.once("progress", resolve),
    );
    a.emit("picturesReady", { pin, index: 0 });
    assert.equal((await second).waiting, 1);

    const opening = state(host, "question");
    assert.equal(
      await b.timeout(2000).emitWithAck("picturesReady", { pin, index: 0 }),
      undefined,
    );
    assert.equal((await opening).index, 0);
    await send(host, "end");
  },
);

test(
  "photo readiness ignores stale or repeated signals and releases disconnected screens",
  { timeout: 5000 },
  async (t) => {
    const { a, b, host, pin } = await setup(t, quiz, false, {
      present: (q) => ({ ...q, image: "/photos/test" }),
      clear() {},
    });
    const preparing = state(host, "loading");
    await send(host, "next");
    assert.equal((await preparing).waiting, 3);
    const progress = new Promise<{ waiting: number }>((resolve) =>
      host.once("progress", resolve),
    );
    host.emit("picturesReady", { pin, index: 0 });
    a.emit("picturesReady", { pin, index: 0 });
    a.emit("picturesReady", { pin, index: 0 });
    b.emit("picturesReady", { pin, index: 1 });
    b.emit("picturesReady", { pin: "000000", index: 0 });
    assert.equal((await progress).waiting, 1);
    assert.ok((await send(a, "vote", { index: 0, answer: [0] })).error);
    const open = state(host, "question");
    b.disconnect();
    const round = await open;
    assert.ok(round.deadline - round.serverTime! >= 19950);
    assert.equal(
      (await send(a, "vote", { index: 0, answer: [0] })).error,
      undefined,
    );
    await send(host, "end");
  },
);

function assertLockedViews(tv: State, own: State, other: State) {
  assert.equal(own.myCorrect, true);
  assert.ok(!("myAnswer" in own));
  assert.equal(other.myCorrect, undefined);
  assert.equal(tv.myCorrect, undefined);
  assert.equal(tv.participants, 2);
  for (const s of [tv, own, other]) {
    assert.deepEqual(s.question?.correct, []);
    assert.equal(s.results, undefined);
    assert.deepEqual(s.ranks, [
      { name: "Al", score: 0 },
      { name: "Bea", score: 0 },
    ]);
  }
}

function assertSpotlight(show: State) {
  assert.deepEqual(show.question?.correct, [0]);
  assert.equal(show.participants, 2);
  assert.equal(show.results!.length, 1);
  assert.ok(show.results![0].elapsedMs! >= 0);
  assert.ok(show.results![0].elapsedMs! < 20000);
  assert.equal(show.ranks[0].score, show.results![0].points);
  assert.equal(show.ranks[0].streak, 1);
  assert.equal(show.ranks[0].movement, undefined);
  assert.equal(show.ranks[1].streak, 0);
  assert.equal(show.ranks[2].streak, undefined);
}

test(
  "a manual lock keeps answers private, freezes attendance and reveals exactly once across reconnects",
  { timeout: 5000 },
  async (t) => {
    const { host, a, b, pin, token, connect, reports } = await setup(
      t,
      { ...quiz, questions: [item()] },
      false,
      undefined,
      { lockedMs: 250, spotlightMs: 250 },
    );
    const waiting = await connect(),
      spectator = await connect(),
      cohost = await connect(true);
    await send(host, "next");
    const vote = { index: 0, answer: [0] };
    await send(a, "vote", vote);
    const locking = [host, a, b].map((s) => state(s, "locked"));
    const spotlight = state(host, "spotlight");
    const ready = state(host, "results");
    await send(host, "next");
    assert.equal(seen.get(host)?.phase, "locked");
    const [tv, own, other] = await Promise.all(locking);
    assertLockedViews(tv, own, other);
    assert.ok((await send(host, "next")).error);
    assert.ok((await send(b, "vote", vote)).error);
    const recovered = await joinDuring(waiting, "locked", { pin, token });
    assert.equal(recovered.myCorrect, true);
    const late = await joinDuring(spectator, "locked", { pin, name: "Late" });
    assert.equal(late.myCorrect, undefined);
    assert.equal(late.participants, 2);
    const show = await spotlight;
    assertSpotlight(show);
    assert.ok((await send(host, "next")).error);
    assert.ok((await send(b, "vote", vote)).error);
    const screen = state(cohost, "spotlight");
    await send(cohost, "resume", { pin });
    assert.deepEqual((await screen).results, show.results);
    const visitor = await connect();
    const view = await joinDuring(visitor, "spotlight", {
      pin,
      name: "Visitor",
    });
    assert.equal(view.participants, 2);
    assert.equal(view.myCorrect, undefined);
    assert.deepEqual(view.me, { name: "Visitor", score: 0 });
    const after = await ready;
    assert.deepEqual(after.results, show.results);
    assert.deepEqual(after.ranks, view.ranks);
    await send(host, "next");
    assert.deepEqual(reports[0].ranks, view.ranks);
    assert.equal(reports[0].rounds.length, 1);
    assert.equal(reports[0].rounds[0].participants, 2);
    await send(host, "end");
  },
);

async function playRound(
  host: Socket,
  index: number,
  votes: [Socket, number][],
) {
  const opening = state(host, "question");
  await send(host, "next");
  assert.equal((await opening).previousOrder, undefined);
  for (const [s, choice] of votes)
    await send(s, "vote", { index, answer: [choice] });
  const locked = state(host, "locked"),
    spotlight = state(host, "spotlight");
  const ready = state(host, "results");
  await send(host, "next");
  assert.equal((await locked).previousOrder, undefined);
  assert.equal((await spotlight).previousOrder, undefined);
  return ready;
}

function assertNoMovement(snapshot: State) {
  assert.equal(snapshot.previousOrder, undefined);
  assert.ok(snapshot.ranks.every((p) => p.movement === undefined));
}

function assertPreviousOrder(current: State, previous: State) {
  assert.deepEqual(
    current.previousOrder,
    previous.ranks.map((r) => r.name),
  );
}

test(
  "streaks and place changes survive polls, respect ties, and skip movement for newcomers",
  { timeout: 5000 },
  async (t) => {
    const { host, a, b, connect, pin } = await setup(t, {
      ...quiz,
      questions: [item(), item(), item(2, "poll", []), item(), item()],
    });
    const first = await playRound(host, 0, [
      [a, 0],
      [b, 1],
    ]);
    assertNoMovement(first);
    const second = await playRound(host, 1, [
      [a, 1],
      [b, 0],
    ]);
    assertPreviousOrder(second, first);
    for (const rank of second.ranks) {
      const previous = first.ranks.find((p) => p.name === rank.name)!;
      assert.equal(
        rank.movement,
        place(first.ranks, previous.score) - place(second.ranks, rank.score),
      );
      assert.equal(rank.streak, rank.name === "Bea" ? 1 : 0);
    }
    const poll = await playRound(host, 2, [[b, 0]]);
    assertNoMovement(poll);
    assert.equal(poll.ranks.find((p) => p.name === "Bea")!.streak, 1);
    assert.equal(poll.results![0].elapsedMs, undefined);
    const newcomer = await connect();
    await send(newcomer, "join", { pin, name: "Cat" });
    const fourth = await playRound(host, 3, [
      [b, 0],
      [newcomer, 0],
    ]);
    assertPreviousOrder(fourth, second);
    assert.equal(fourth.ranks[0].name, "Bea");
    assert.equal(fourth.ranks[0].streak, 2);
    // Bea has overtaken Al by now regardless of a possible tie in round two.
    const netMovement = (name: string) =>
      [second, fourth].reduce(
        (sum, s) => sum + s.ranks.find((p) => p.name === name)!.movement!,
        0,
      );
    assert.equal(netMovement("Bea"), 1);
    assert.ok(netMovement("Al") < 0);
    assert.equal(
      fourth.ranks.find((p) => p.name === "Cat")!.movement,
      undefined,
    );
    const last = await playRound(host, 4, []);
    assert.ok(last.ranks.every((p) => p.streak === 0));
    assertPreviousOrder(last, fourth);
    const finished = state(host, "finished");
    await send(host, "next");
    assert.equal((await finished).previousOrder, undefined);
    await send(host, "end");
  },
);

test(
  "ending during either reveal stage cancels pending transitions before another room opens",
  { timeout: 5000 },
  async (t) => {
    const { host, a, reports } = await setup(t, quiz, false, undefined, {
      lockedMs: 75,
      spotlightMs: 75,
    });
    for (const stage of ["locked", "spotlight"] as const) {
      await send(host, "next");
      const paused = state(host, stage);
      await send(host, "next");
      await paused;
      assert.ok(!(await send(host, "end")).error);
      const { pin } = await send(host, "start", { id: quiz.id });
      await new Promise((resolve) => setTimeout(resolve, 180));
      assert.deepEqual(seen.get(host), { pin, index: 0, phase: "lobby" });
      // The next game needs a player as well.
      assert.ok((await send(a, "join", { pin, name: "Again" })).token);
    }
    assert.equal(reports.length, 0);
    await send(host, "end");
  },
);

test(
  "an unmounted starter cannot block photo loading by a resumed host",
  { timeout: 5000 },
  async (t) => {
    const {
      host: starter,
      a,
      b,
      pin,
      connect,
    } = await setup(t, quiz, false, { present: (q) => q, clear() {} });
    const host = await connect(true);
    await send(host, "resume", { pin });
    const prepare = state(host, "loading");
    await send(host, "next");
    assert.equal((await prepare).waiting, 3);
    const opening = state(host, "question");
    for (const screen of [host, a, b])
      screen.emit("picturesReady", { pin, index: 0 });
    assert.equal((await opening).index, 0);
    const results = state(host, "results");
    await send(host, "next");
    await results;
    await send(starter, "resume", { pin });
    const another = state(host, "loading");
    await send(host, "next");
    assert.equal((await another).waiting, 4);
    await send(host, "end");
  },
);

test(
  "only the voter gets an instant verdict, including on resume, with no verdict for surveys",
  { timeout: 6000 },
  async (t) => {
    const { host, a, b, token, pin, connect } = await setup(t, {
      ...quiz,
      questions: [
        item(),
        item(2, "poll", []),
        item(2, "anonymous", []),
        item(0, "cloud", ""),
        item(0, "rating", []),
      ],
    });
    await send(host, "next");
    const progressOf = (s: Socket) =>
      new Promise<State>((resolve) => s.once("progress", resolve));
    const updates = [host, b, a].map(progressOf);
    assert.deepEqual(await send(a, "vote", { index: 0, answer: [1] }), {
      myCorrect: false,
    });
    const [tv, other, own] = await Promise.all(updates);
    assert.equal(tv.myCorrect, undefined);
    assert.equal(other.myCorrect, undefined);
    assert.equal(own.myCorrect, false);
    assert.ok((await send(a, "vote", { index: 0, answer: [0] })).error);
    assert.deepEqual(await send(b, "vote", { index: 0, answer: [0] }), {
      myCorrect: true,
    });
    const c = await connect();
    const snapshot = state(c, "question");
    await send(c, "join", { pin, token });
    const resumed = await snapshot;
    assert.equal(resumed.myCorrect, false);
    assert.deepEqual(resumed.question?.correct, []);
    assert.ok(resumed.ranks.every((r) => r.score === 0));
    for (const [i, answer] of [[0], [0], "lime", [4]].entries()) {
      const done = state(host, "results");
      await send(host, "next");
      await done;
      const next = state(b, "question");
      await send(host, "next");
      assert.equal((await next).myCorrect, undefined);
      const progress = progressOf(b);
      assert.deepEqual(await send(b, "vote", { index: i + 1, answer }), {});
      assert.equal((await progress).myCorrect, undefined);
    }
    await send(host, "end");
  },
);

async function openRoom(t: test.TestContext, size: number) {
  const { host, a, b, connect, pin, reports } = await setup(t, {
    ...quiz,
    questions: [item(2)],
  });
  const joiners = await joinPhones(connect, pin, size - 2);
  const ready = Promise.all(
    [a, b, ...joiners.map((p) => p.socket)].map((s) => state(s, "question")),
  );
  await send(host, "next");
  const [opening] = await ready;
  return { host, a, b, connect, pin, reports, joiners, opening };
}

for (const [size, transport] of [
  [16, "websocket"],
  [20, "polling"],
] as const)
  test(
    `${size} players keep one vote each when eight reconnect by ${transport} before and after voting`,
    { timeout: 10000 },
    async (t) => {
      const { host, a, b, connect, pin, reports, joiners, opening } =
        await openRoom(t, size);
      const vote = (s: Socket) => send(s, "vote", { index: 0, answer: [0] });
      const voteOnce = async ({ socket }: { socket: Socket }) =>
        assert.equal((await vote(socket)).error, undefined);
      const dropped = joiners.slice(0, 8);
      await Promise.all(dropped.slice(0, 4).map(voteOnce));
      for (const p of dropped) p.socket.disconnect();
      await Promise.all(joiners.slice(8).map(voteOnce));
      await Promise.all(
        dropped.map(async ({ token, name }, i) => {
          const socket = await connect(false, transport);
          assert.equal(socket.io.engine.transport.name, transport);
          const snapshot = await joinDuring(socket, "question", { pin, token });
          assert.equal(snapshot.me?.name, name);
          assert.equal(snapshot.ranks.length, size);
          assert.equal(snapshot.deadline, opening.deadline);
          assert.deepEqual(snapshot.question?.correct, []);
          assert.equal(Boolean(snapshot.voted), i < 4);
          const ack = await vote(socket);
          if (i < 4) assert.equal(ack.error, "Already voted");
          else assert.equal(ack.error, undefined);
        }),
      );
      for (const socket of [a, b])
        assert.equal((await vote(socket)).error, undefined);
      const reveal = state(host, "results");
      await send(host, "next");
      assert.equal((await reveal).count, size);
      const finished = state(host, "finished");
      await send(host, "next");
      await finished;
      const round = reports[0].rounds[0];
      assert.equal(round.participants, size);
      assert.equal(round.results.length, size);
      assert.deepEqual(
        new Set(round.results.map((r) => r.name)),
        new Set(["Al", "Bea", ...joiners.map((p) => p.name)]),
      );
      assert.deepEqual(breakdown(round.question, round.results, size), {
        correct: size,
        wrong: 0,
        skipped: 0,
      });
    },
  );

test(
  "the deadline rejects a vote even before the lock timer runs",
  { timeout: 5000 },
  async (t) => {
    const { host, a, b } = await setup(t);
    const opening = state(a, "question");
    await send(host, "next");
    const { deadline } = await opening;
    const clock = t.mock.method(Date, "now", () => deadline - 1);
    const vote = { index: 0, answer: [0] };
    assert.equal((await send(a, "vote", vote)).error, undefined);
    clock.mock.mockImplementation(() => deadline);
    assert.equal((await send(b, "vote", vote)).error, "Voting is closed");
  },
);

test(
  "a correct answer halfway through a 20 second round earns 750 points in 10000 ms",
  { timeout: 5000 },
  async (t) => {
    const { host, a } = await setup(t);
    const opening = state(a, "question");
    await send(host, "next");
    const { deadline } = await opening;
    const clock = t.mock.method(Date, "now", () => deadline - 10000);
    assert.equal(
      (await send(a, "vote", { index: 0, answer: [0] })).error,
      undefined,
    );
    clock.mock.restore();
    const revealed = state(host, "results");
    await send(host, "next");
    const result = (await revealed).results!;
    assert.equal(result.length, 1);
    assert.equal(result[0].points, 750);
    assert.equal(result[0].elapsedMs, 10000);
  },
);

test(
  "a vote arriving after the host ends the game is rejected safely",
  { timeout: 5000 },
  async (t) => {
    const { host, a } = await setup(t);
    const opening = state(a, "question");
    await send(host, "next");
    await opening;
    assert.equal((await send(host, "end")).error, undefined);
    const reply = await send(a, "vote", { index: 0, answer: [0] });
    assert.equal(reply.error, "Voting is closed");
  },
);

async function delayedGame(t: test.TestContext) {
  const http = createServer();
  const server = new Server(http);
  server.use((s, next) => {
    s.data.principal = localPrincipal(true);
    next();
  });
  const pending: Array<{
    resolve: (value: Quiz) => void;
    reject: (error: Error) => void;
  }> = [];
  games(
    server,
    () =>
      new Promise<Quiz>((resolve, reject) => pending.push({ resolve, reject })),
    (_, key) => ({ status: "committed", id: key }),
  );
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const clients: Socket[] = [];
  t.after(async () => {
    clients.forEach((client) => client.disconnect());
    await server.close();
  });
  const connect = clientFactory(address.port, clients);
  async function load(index: number) {
    while (pending.length <= index)
      await new Promise<void>((resolve) => setImmediate(resolve));
    return pending[index];
  }
  return { connect, load };
}

test(
  "delayed quiz loads cannot replace a concurrently started game and failures permit retry",
  { timeout: 5000 },
  async (t) => {
    const { connect, load } = await delayedGame(t);
    const host = await connect(true);
    const first = send(host, "start", { id: "1" });
    const second = send(host, "start", { id: "1" });
    (await load(1)).resolve(quiz);
    const winner = await second;
    assert.match(winner.pin, /^\d{6}$/);
    (await load(0)).resolve(quiz);
    const loser = await first;
    assert.match(loser.error, /already running/);
    assert.equal(loser.pin, winner.pin);
    assert.equal((await send(host, "active")).pin, winner.pin);
    await send(host, "end", { pin: winner.pin, confirmed: true });
    const failed = send(host, "start", { id: "1" });
    (await load(2)).reject(Error("private storage error"));
    assert.match((await failed).error, /Cannot load quiz/);
    const retry = send(host, "start", { id: "1" });
    (await load(3)).resolve(quiz);
    assert.match((await retry).pin, /^\d{6}$/);
  },
);

test(
  "a pending start cannot reopen a room after another host ends the game",
  { timeout: 5000 },
  async (t) => {
    const { connect, load } = await delayedGame(t);
    const firstHost = await connect(true);
    const secondHost = await connect(true);
    const first = send(firstHost, "start", { id: quiz.id });
    const slow = await load(0);
    const second = send(secondHost, "start", { id: quiz.id });
    (await load(1)).resolve(quiz);
    const { pin } = await second;
    assert.match(pin, /^\d{6}$/);
    assert.deepEqual(
      await send(secondHost, "end", { pin, confirmed: true }),
      {},
    );
    slow.resolve(quiz);
    assert.match((await first).error, /already moved on/);
    assert.equal((await send(firstHost, "active")).pin, undefined);
  },
);

async function authorityRoom(
  t: test.TestContext,
  getQuiz: () => Quiz | Promise<Quiz> = () => quiz,
) {
  const http = createServer();
  const server = new Server(http);
  server.use((socket, next) => {
    const account = { "valid-a": "a", "valid-b": "b" }[
      socket.handshake.auth.token as string
    ];
    socket.data.principal = account ? { role: "host", account } : undefined;
    next();
  });
  let permitted = true;
  games(
    server,
    getQuiz,
    () => ({ status: "committed", id: "report" }),
    undefined,
    undefined,
    undefined,
    (principal) =>
      Boolean(
        permitted &&
        principal &&
        typeof principal === "object" &&
        "role" in principal &&
        principal.role === "host" &&
        "account" in principal &&
        principal.account === "a",
      ),
  );
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const port = address.port;
  const clients: Socket[] = [];
  t.after(async () => {
    clients.forEach((client) => client.disconnect());
    await server.close();
  });
  async function connect(token: string, owner: string) {
    const client = io("http://127.0.0.1:" + port, {
      auth: { token, owner },
      transports: ["websocket"],
    });
    clients.push(client);
    await new Promise<void>((resolve) => client.once("connect", resolve));
    return client;
  }
  return {
    connect,
    revoke: () => {
      permitted = false;
    },
  };
}

test("room host authority uses only trusted socket principals", async (t) => {
  const { connect, revoke } = await authorityRoom(t);
  const a = await connect("valid-a", "b");
  const b = await connect("valid-b", "a");
  const fake = await connect("invalid", "a");
  for (const client of [b, fake]) {
    assert.equal(
      (await send(client, "active", { owner: "a" })).error,
      "Host only",
    );
    assert.equal(
      (await send(client, "start", { id: quiz.id, owner: "a" })).error,
      "Host only",
    );
  }
  const { pin } = await send(a, "start", { id: quiz.id });
  assert.match(pin, /^\d{6}$/);
  assert.equal(
    (await send(b, "resume", { pin, owner: "a" })).error,
    "Game unavailable",
  );
  assert.equal((await send(a, "resume", { pin })).error, undefined);
  const joined = await send(b, "join", { pin, name: "Guest" });
  assert.ok(joined.token);
  const reconnected = await connect("invalid", "a");
  assert.equal(
    (await send(reconnected, "join", { pin, token: joined.token })).error,
    undefined,
  );
  for (const event of [
    "allowCheers",
    "questionBox",
    "remove",
    "pace",
    "teams",
    "pause",
    "door",
    "moderate",
    "approve",
    "next",
    "skip",
    "podium",
    "end",
  ]) {
    assert.equal(
      (await send(b, event, { pin, phase: "lobby", index: 0, owner: "a" }))
        .error,
      "Host only",
      event,
    );
  }
  assert.equal((await send(a, "active")).pin, pin);
  assert.equal(
    (await send(a, "next", { pin, phase: "lobby", index: 0 })).error,
    undefined,
  );
  revoke();
  assert.equal((await send(a, "active")).error, "Host only");
  assert.equal((await send(a, "resume", { pin })).error, "Game unavailable");
});

test("a pending start rechecks the room host authority after loading", async (t) => {
  const entered = Promise.withResolvers<void>();
  const loaded = Promise.withResolvers<Quiz>();
  const { connect, revoke } = await authorityRoom(t, () => {
    entered.resolve();
    return loaded.promise;
  });
  const host = await connect("valid-a", "a");
  const starting = send(host, "start", { id: quiz.id });
  await entered.promise;
  revoke();
  loaded.resolve(quiz);
  assert.equal((await starting).error, "Host only");
  assert.equal((await send(host, "active")).error, "Host only");
});

test("request listener acknowledges a rejected async handler", async () => {
  const { listenRequest } = await import("../src/socketRequest.ts");
  let receive: (...args: unknown[]) => void = () => {};
  listenRequest(
    {
      on(_event, handler) {
        receive = handler;
      },
    },
    "request",
    async () => {
      throw Error("private failure");
    },
  );
  const reply = await new Promise((resolve) => receive({}, resolve));
  assert.deepEqual(reply, { error: "Game unavailable" });
});

test("a structural room connection handles requests, live authority and teardown", async () => {
  const handlers = new Map<string, (...args: any[]) => void>();
  const outgoing: string[] = [];
  const socket = {
    id: "host",
    connected: true,
    data: { principal: localPrincipal(true) },
    on(event: string, handler: (...args: any[]) => void) {
      handlers.set(event, handler);
    },
    emit(event: string) {
      outgoing.push(event);
      return true;
    },
  };
  const room = createRoom(
    () => quiz,
    () => ({ status: "committed", id: "report" }),
  );
  room.connect(socket);
  const request = (event: string, body: object = {}) =>
    new Promise<any>((resolve) => handlers.get(event)!(body, resolve));
  const { pin } = await request("start", { id: quiz.id });
  assert.match(pin, /^\d{6}$/);
  assert.equal((await request("active")).pin, pin);
  socket.data.principal = localPrincipal(false);
  assert.equal((await request("active")).error, "Host only");
  socket.connected = false;
  handlers.get("disconnect")!();
  room.shutdown();
  assert.ok(outgoing.includes("state"));
  assert.equal((await request("active")).error, "Host only");
  socket.data.principal = localPrincipal(true);
  socket.connected = true;
  assert.equal(
    (await request("start", { id: quiz.id })).error,
    "Game unavailable",
  );
});
