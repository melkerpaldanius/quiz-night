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
import { hostedRoom, useHostedSocketAdmission } from "../src/hostedRoom.ts";
import { asyncQuizStorage, OwnerScopedStore } from "../src/store.ts";
import { ownerScopedReports } from "../src/liveReportStorage.ts";
import {
  composeIdentity,
  type AccountId,
  type HostedSession,
} from "../src/identity.ts";
import type { State } from "../src/types.ts";
import { draft, question } from "./evening.ts";

function createStores(dir: string) {
  const a = new OwnerScopedStore(dir, "a");
  const b = new OwnerScopedStore(dir, "b");
  a.save(draft({ id: "same", title: "A", questions: [question()] }));
  b.save(draft({ id: "same", title: "B", questions: [question()] }));
  b.save(draft({ id: "b-only", title: "Private B", questions: [question()] }));
  return { a, b };
}

function trustRoomHosts(server: Server) {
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
    [
      "revoked-host",
      {
        principal: { role: "host", account: "a" as AccountId },
        expiresAt: 2,
        revoked: true,
      },
    ],
    [
      "expired-host",
      {
        principal: { role: "host", account: "a" as AccountId },
        expiresAt: 1,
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
  useHostedSocketAdmission(server, identity);
}

function registerHostedRoom(
  server: Server,
  a: OwnerScopedStore,
  b: OwnerScopedStore,
  db: DatabaseSync,
  selected: string[],
) {
  hostedRoom(server, "a" as AccountId, (owner) => {
    selected.push(owner);
    const store = owner === "a" ? a : b;
    return {
      quizzes: asyncQuizStorage(store),
      saveReport: ownerScopedReports(db, store, owner).save,
    };
  });
}

function send(client: Socket, event: string, body: object) {
  return client.timeout(3000).emitWithAck(event, body);
}

type Send = typeof send;

async function roomFixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "quiz-hosted-room-"));
  const db = new DatabaseSync(":memory:");
  const { a, b } = createStores(dir);
  const http = createServer();
  const server = new Server(http);
  trustRoomHosts(server);
  const selected: string[] = [];
  registerHostedRoom(server, a, b, db, selected);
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
  async function connect(
    token: string | undefined,
    options: { origin?: string; owner?: string; role?: string } = {},
  ) {
    const { origin = "https://quiz.test", owner = "a", role } = options;
    const client = io("http://127.0.0.1:" + port, {
      auth: { token, owner, role },
      extraHeaders: { Origin: origin },
      transports: ["websocket"],
    });
    clients.push(client);
    await new Promise<void>((resolve, reject) => {
      client.once("connect", resolve);
      client.once("connect_error", reject);
    });
    return client;
  }
  return { connect, a, b, db, selected };
}

async function startOwnedRoom(host: Socket, other: Socket, sendEvent: Send) {
  assert.equal(
    (await sendEvent(other, "start", { id: "same", owner: "a" })).error,
    "Host only",
  );
  assert.ok((await sendEvent(host, "start", { id: "b-only" })).error);
  const { pin } = await sendEvent(host, "start", { id: "same" });
  assert.match(pin, /^\d{6}$/);
  assert.equal(
    (await sendEvent(other, "resume", { pin, owner: "a" })).error,
    "Game unavailable",
  );
  return pin;
}

async function verifyGuestQuestionAndVote(
  host: Socket,
  guest: Socket,
  pin: string,
  sendEvent: Send,
) {
  assert.ok((await sendEvent(guest, "join", { pin, name: "Guest" })).token);
  const questionState = new Promise<State>((resolve) =>
    guest.once("state", resolve),
  );
  assert.equal(
    (await sendEvent(host, "next", { pin, phase: "lobby", index: 0 })).error,
    undefined,
  );
  const questionView = await questionState;
  assert.equal(questionView.phase, "question");
  assert.deepEqual(questionView.question?.correct, []);
  assert.equal(
    (await sendEvent(guest, "vote", { pin, index: 0, answer: [0] })).error,
    undefined,
  );
}

async function verifyHostResults(
  host: Socket,
  other: Socket,
  guest: Socket,
  pin: string,
  a: OwnerScopedStore,
  b: OwnerScopedStore,
  db: DatabaseSync,
  sendEvent: Send,
) {
  const results = new Promise<State>((resolve) => {
    const listener = (state: State) => {
      if (state.phase === "results") {
        guest.off("state", listener);
        resolve(state);
      }
    };
    guest.on("state", listener);
  });
  await sendEvent(host, "next", { pin, phase: "question", index: 0 });
  await results;
  assert.equal(
    (await sendEvent(other, "next", { pin, phase: "results", index: 0 })).error,
    "Host only",
  );
  assert.equal(
    (await sendEvent(host, "next", { pin, phase: "results", index: 0 })).error,
    undefined,
  );
  const reportsA = (await ownerScopedReports(db, a, "a").list()).reports;
  assert.equal(reportsA.length, 1);
  assert.equal(reportsA[0].title, "A");
  assert.equal((await ownerScopedReports(db, b, "b").list()).reports.length, 0);
}

test("a hosted room binds controls, quiz reads and reports to its verified owner", async (t) => {
  const { connect, a, b, db, selected } = await roomFixture(t);
  const host = await connect("verified-a", { owner: "b", role: "guest" });
  const other = await connect("verified-b", { owner: "a", role: "host" });
  const guest = await connect(undefined);
  const invalid = await connect("unknown-token", { owner: "a", role: "host" });
  const revoked = await connect("revoked-host", { owner: "a", role: "host" });
  const expired = await connect("expired-host", { owner: "a", role: "host" });
  assert.equal((await send(invalid, "start", { id: "same" })).error, "Host only");
  assert.equal((await send(revoked, "start", { id: "same" })).error, "Host only");
  assert.equal((await send(expired, "start", { id: "same" })).error, "Host only");
  assert.deepEqual(selected, ["a"]);
  const pin = await startOwnedRoom(host, other, send);
  await verifyGuestQuestionAndVote(host, guest, pin, send);
  await verifyHostResults(host, other, guest, pin, a, b, db, send);
});

test("host admission rejects a socket from an unapproved origin", async (t) => {
  const { connect } = await roomFixture(t);
  for (const origin of ["http://quiz.test", "https://attacker.test"]) {
    await assert.rejects(
      connect("verified-a", { origin }),
      /Origin not allowed/,
    );
  }
});
