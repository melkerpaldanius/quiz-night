import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { Server } from "socket.io";
import { io, type Socket } from "socket.io-client";
import { hostedRoom } from "../src/hostedRoom.ts";
import { asyncQuizStorage, OwnerScopedStore } from "../src/store.ts";
import { ownerScopedReports } from "../src/liveReportStorage.ts";
import {
  composeIdentity,
  type AccountId,
  type HostedSession,
} from "../src/identity.ts";
import type { State } from "../src/types.ts";
import { draft, question } from "./evening.ts";

async function roomFixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "quiz-hosted-room-"));
  const db = new DatabaseSync(":memory:");
  const a = new OwnerScopedStore(dir, "a");
  const b = new OwnerScopedStore(dir, "b");
  a.save(draft({ id: "same", title: "A", questions: [question()] }));
  b.save(draft({ id: "same", title: "B", questions: [question()] }));
  b.save(draft({ id: "b-only", title: "Private B", questions: [question()] }));
  const http = createServer();
  const server = new Server(http);
  const sessions = new Map<string, HostedSession>([
    [
      "verified-a",
      {
        principal: { role: "host", account: "a" as AccountId },
        expiresAt: 2,
        revoked: false,
      },
    ],
    [
      "verified-b",
      {
        principal: { role: "host", account: "b" as AccountId },
        expiresAt: 2,
        revoked: false,
      },
    ],
  ]);
  const identity = composeIdentity({
    profile: "hosted",
    origins: ["https://quiz.test"],
    now: () => 1,
    async resolve(credential) {
      return sessions.get(credential);
    },
  });
  server.use(async (socket, next) => {
    const account = await identity.identifyHost({
      origin: socket.handshake.headers.origin,
      credential: socket.handshake.auth.token,
    });
    socket.data.principal = account && { role: "host", account };
    next();
  });
  const selected: string[] = [];
  hostedRoom(server, "a" as AccountId, (owner) => {
    selected.push(owner);
    const store = owner === "a" ? a : b;
    return {
      quizzes: asyncQuizStorage(store),
      saveReport: ownerScopedReports(db, store, owner).save,
    };
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const port = address.port;
  const clients: Socket[] = [];
  t.after(async () => {
    clients.forEach((client) => client.disconnect());
    await server.close();
    a.close();
    b.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function connect(token: string, owner = "a") {
    const client = io("http://127.0.0.1:" + port, {
      auth: { token, owner },
      extraHeaders: { Origin: "https://quiz.test" },
      transports: ["websocket"],
    });
    clients.push(client);
    await new Promise<void>((resolve) => client.once("connect", resolve));
    return client;
  }
  return { connect, a, b, db, selected };
}

test("a hosted room binds controls, quiz reads and reports to its verified owner", async (t) => {
  const { connect, a, b, db, selected } = await roomFixture(t);
  const host = await connect("verified-a");
  const other = await connect("verified-b");
  const guest = await connect("fake");
  const send = (client: Socket, event: string, body: object) =>
    client.timeout(3000).emitWithAck(event, body);
  assert.deepEqual(selected, ["a"]);
  assert.equal(
    (await send(other, "start", { id: "same", owner: "a" })).error,
    "Host only",
  );
  assert.ok((await send(host, "start", { id: "b-only" })).error);
  const { pin } = await send(host, "start", { id: "same" });
  assert.match(pin, /^\d{6}$/);
  assert.equal(
    (await send(other, "resume", { pin, owner: "a" })).error,
    "Game unavailable",
  );
  assert.ok((await send(guest, "join", { pin, name: "Guest" })).token);
  const questionState = new Promise<State>((resolve) =>
    guest.once("state", resolve),
  );
  assert.equal(
    (await send(host, "next", { pin, phase: "lobby", index: 0 })).error,
    undefined,
  );
  const questionView = await questionState;
  assert.equal(questionView.phase, "question");
  assert.deepEqual(questionView.question?.correct, []);
  assert.equal(
    (await send(guest, "vote", { pin, index: 0, answer: [0] })).error,
    undefined,
  );
  const results = new Promise<State>((resolve) => {
    const listener = (state: State) => {
      if (state.phase === "results") {
        guest.off("state", listener);
        resolve(state);
      }
    };
    guest.on("state", listener);
  });
  await send(host, "next", { pin, phase: "question", index: 0 });
  await results;
  assert.equal(
    (await send(other, "next", { pin, phase: "results", index: 0 })).error,
    "Host only",
  );
  assert.equal(
    (await send(host, "next", { pin, phase: "results", index: 0 })).error,
    undefined,
  );
  const reportsA = (await ownerScopedReports(db, a, "a").list()).reports;
  assert.equal(reportsA.length, 1);
  assert.equal(reportsA[0].title, "A");
  assert.equal((await ownerScopedReports(db, b, "b").list()).reports.length, 0);
});
