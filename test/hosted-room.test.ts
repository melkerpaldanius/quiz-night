import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { Server, type Socket as ServerSocket } from "socket.io";
import { io, type Socket } from "socket.io-client";
import { hostedRoom, useHostedSocketAdmission } from "../src/hostedRoom.ts";
import { hostedNode } from "../src/hostedNode.ts";
import { asyncQuizStorage, OwnerScopedStore } from "../src/store.ts";
import { ownerScopedReports } from "../src/liveReportStorage.ts";
import { scopedSessions } from "../src/submissions.ts";
import {
  composeIdentity,
  type AccountId,
  type HostedSession,
} from "../src/identity.ts";
import type { State } from "../src/types.ts";
import type { LiveReportWriter } from "../src/liveReport.ts";
import { draft, question } from "./evening.ts";

function createStores(dir: string) {
  const a = new OwnerScopedStore(dir, "a");
  const b = new OwnerScopedStore(dir, "b");
  a.save(draft({ id: "same", title: "A", questions: [question()] }));
  b.save(draft({ id: "same", title: "B", questions: [question()] }));
  b.save(draft({ id: "b-only", title: "Private B", questions: [question()] }));
  return { a, b };
}

function hostSessions() {
  return new Map<string, HostedSession>([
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
      "verified-a-second",
      {
        principal: { role: "host", account: "a" as AccountId },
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
}

function deferredSession() {
  let resolve!: (value: HostedSession | undefined) => void;
  let markEntered!: () => void;
  const entered = new Promise<void>((done) => (markEntered = done));
  const promise = new Promise<HostedSession | undefined>((done) => {
    resolve = done;
  });
  return { entered, promise, resolve, start: markEntered };
}

function hostedIdentityFixture() {
  const sessions = hostSessions();
  const pending = new Map<string, ReturnType<typeof deferredSession>>();
  const unavailable = new Set<string>();
  const lookups = new Map<string, number>();
  const identity = composeIdentity({
    profile: "hosted",
    origins: ["https://quiz.test"],
    now: () => 1,
    async resolve(credential) {
      lookups.set(credential, (lookups.get(credential) ?? 0) + 1);
      if (unavailable.has(credential)) throw new Error("Identity unavailable");
      const delayed = pending.get(credential);
      if (delayed) {
        delayed.start();
        return delayed.promise;
      }
      return sessions.get(credential);
    },
  });
  return { identity, sessions, pending, unavailable, lookups };
}

function trustRoomHosts(server: Server, leaseMs: number) {
  const fixture = hostedIdentityFixture();
  useHostedSocketAdmission(server, fixture.identity, { leaseMs });
  return fixture;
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

function waitForDisconnect(socket: Socket) {
  return new Promise<void>((resolve) => socket.once("disconnect", () => resolve()));
}

type Send = typeof send;
type ClientOptions = {
  origin?: string;
  owner?: string;
  role?: string;
  denyHost?: boolean;
};

function startRoomClient(
  port: number,
  clients: Socket[],
  token: string | undefined,
  options: ClientOptions = {},
) {
  const {
    origin = "https://quiz.test",
    owner = "a",
    role,
    denyHost,
  } = options;
  const client = io("http://127.0.0.1:" + port, {
    auth: { token, owner, role, denyHost },
    extraHeaders: { Origin: origin },
    transports: ["websocket"],
  });
  clients.push(client);
  return client;
}

async function connectRoomClient(client: Socket) {
  await new Promise<void>((resolve, reject) => {
    client.once("connect", resolve);
    client.once("connect_error", reject);
  });
  return client;
}

async function roomFixture(
  t: TestContext,
  leaseMs = 30_000,
  denyLaterMiddleware = false,
) {
  const dir = mkdtempSync(join(tmpdir(), "quiz-hosted-room-"));
  const db = new DatabaseSync(":memory:");
  const { a, b } = createStores(dir);
  const http = createServer();
  const server = new Server(http);
  const auth = {
    ...trustRoomHosts(server, leaseMs),
    admitted: new Map<string, ServerSocket>(),
  };
  if (denyLaterMiddleware)
    server.use((socket, next) => {
      if (socket.handshake.auth.denyHost) next(new Error("Denied later."));
      else next();
    });
  server.on("connection", (socket) => {
    const credential = socket.handshake.auth.token;
    if (typeof credential === "string") auth.admitted.set(credential, socket);
  });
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
  const startClient = (token: string | undefined, options?: ClientOptions) =>
    startRoomClient(port, clients, token, options);
  const connect = async (token: string | undefined, options?: ClientOptions) =>
    connectRoomClient(startClient(token, options));
  return { connect, startClient, a, b, db, selected, ...auth };
}

async function hostedRoundTripFixture(t: TestContext, multiRoom = false, maxOwnerRooms?: number, saveOverride?: LiveReportWriter, guestAdmissionLimits?: { connections: number; perConnection: number; global: number; windowMs: number }, guestAdmissionWaitMs?: number) {
  const dir = mkdtempSync(join(tmpdir(), "quiz-hosted-roundtrip-"));
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const { a, b } = createStores(dir);
  const { identity } = hostedIdentityFixture();
  const sessions = scopedSessions(db, a);
  const roomBindings: string[] = [];
  const node = hostedNode({
    identity,
    owner: "a" as AccountId,
    multiRoom,
    maxOwnerRooms,
    guestAdmissionLimits,
    guestAdmissionWaitMs,
    bindRoom(owner) {
      roomBindings.push(owner);
      const store = owner === "a" ? a : b;
      return { quizzes: asyncQuizStorage(store), saveReport: saveOverride ?? ownerScopedReports(db, store, owner).save };
    },
    guestSessions: sessions.guest,
    now: () => 1,
    async ownerData(owner) {
      const store = owner === "a" ? a : b;
      return {
        store: asyncQuizStorage(store),
        hostSessions: sessions.host(owner),
      };
    },
  });
  const { http, socketServer } = node;
  const clients: Socket[] = [];
  t.after(async () => {
    clients.forEach((client) => client.disconnect());
    try {
      await new Promise<void>((resolve) => socketServer.close(() => resolve()));
    } finally {
      a.close();
      b.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address === "object");
  return {
    apiBase: `http://127.0.0.1:${address.port}`,
    startClient: (token: string | undefined) => startRoomClient(address.port, clients, token),
    connect: (token: string | undefined, options?: ClientOptions) =>
      connectRoomClient(startRoomClient(address.port, clients, token, options)),
    a, b, db, roomBindings,
  };
}

async function hostedPost(
  base: string,
  action: string,
  token: string,
  body: Record<string, unknown>,
) {
  return fetch(`${base}/api/${action}`, {
    method: "POST",
    headers: {
      Origin: "https://quiz.test",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function verifyHttpQuizOwnership(base: string) {
  const beforeSave = await hostedPost(base, "quiz", "verified-a", {
    id: "same",
  });
  const { version } = (await beforeSave.json()) as { version: string };
  const quizA = draft({
    id: "same",
    title: "Saved for A",
    questions: [question()],
  });
  const saved = await hostedPost(base, "save", "verified-a", {
    id: "same",
    quiz: quizA,
    version,
  });
  assert.equal(saved.status, 200);
  const readA = await hostedPost(base, "quiz", "verified-a", { id: "same" });
  const readB = await hostedPost(base, "quiz", "verified-b", { id: "same" });
  assert.equal(
    ((await readA.json()) as { quiz: { title: string } }).quiz.title,
    "Saved for A",
  );
  assert.equal(
    ((await readB.json()) as { quiz: { title: string } }).quiz.title,
    "B",
  );
}

async function verifyHttpReportOwnership(base: string) {
  const shelf = await hostedPost(base, "library", "verified-a", {});
  const reports = ((await shelf.json()) as { reports: { id: string }[] }).reports;
  assert.equal(reports.length, 1);
  const reportId = reports[0].id;
  const reportA = await hostedPost(base, "report", "verified-a", {
    id: reportId,
  });
  assert.equal(reportA.status, 200);
  assert.equal(((await reportA.json()) as { title: string }).title, "Saved for A");
  assert.equal(
    (await hostedPost(base, "report", "verified-b", { id: reportId })).status,
    404,
  );
}

function identityLookupCount(lookups: Map<string, number>) {
  return [...lookups.values()].reduce((count, calls) => count + calls, 0);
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
  expectedTitle = "A",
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
  assert.equal(reportsA[0].title, expectedTitle);
  assert.equal((await ownerScopedReports(db, b, "b").list()).reports.length, 0);
}

test("a hosted room binds controls, quiz reads and reports to its verified owner", async (t) => {
  const { connect, a, b, db, selected, lookups } = await roomFixture(t);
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
  const lookupsBeforeGuest = identityLookupCount(lookups);
  await verifyGuestQuestionAndVote(host, guest, pin, send);
  assert.equal(identityLookupCount(lookups), lookupsBeforeGuest);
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

test("revoked host lease disconnects without disrupting guests or host broadcasts", async (t) => {
  const leaseMs = 240;
  const { connect, sessions, lookups, admitted } = await roomFixture(t, leaseMs);
  const host = await connect("verified-a");
  const secondHost = await connect("verified-a-second");
  const guest = await connect(undefined);
  const { pin } = await send(host, "start", { id: "same" });
  await send(secondHost, "resume", { pin });
  const serverHost = admitted.get("verified-a");
  assert.ok(serverHost);
  const emitted = t.mock.method(serverHost, "emit");
  const session = sessions.get("verified-a");
  assert.ok(session);
  session.revoked = true;
  await waitForDisconnect(host);
  assert.equal(serverHost.data.principal, undefined);
  assert.equal(serverHost.connected, false);
  const callsAfterRevoke = lookups.get("verified-a");
  await new Promise((resolve) => setTimeout(resolve, leaseMs * 2));
  assert.equal(lookups.get("verified-a"), callsAfterRevoke);
  const emittedBeforeDoor = emitted.mock.calls.length;
  await send(secondHost, "door", { pin, closed: false });
  const laterEvents = emitted.mock.calls
    .slice(emittedBeforeDoor)
    .map(({ arguments: args }) => args[0]);
  assert.equal(laterEvents.includes("progress"), false);
  const reconnect = await connect("verified-a");
  assert.equal((await send(reconnect, "start", { id: "same" })).error, "Host only");
  await verifyGuestQuestionAndVote(secondHost, guest, pin, send);
});

test("host lease disconnects when revalidation is overdue", async (t) => {
  const { connect, pending, admitted } = await roomFixture(t, 160);
  const host = await connect("verified-a");
  const serverHost = admitted.get("verified-a");
  assert.ok(serverHost);
  pending.set("verified-a", deferredSession());
  await waitForDisconnect(host);
  assert.equal(serverHost.data.principal, undefined);
  assert.equal(serverHost.connected, false);
});

test("host lease disconnects when identity verification becomes unavailable", async (t) => {
  const { connect, unavailable, admitted } = await roomFixture(t, 160);
  const host = await connect("verified-a");
  const serverHost = admitted.get("verified-a");
  assert.ok(serverHost);
  unavailable.add("verified-a");
  await waitForDisconnect(host);
  assert.equal(serverHost.data.principal, undefined);
});

test("host lease disconnects when the credential resolves to another account", async (t) => {
  const { connect, sessions, admitted } = await roomFixture(t, 160);
  const host = await connect("verified-a");
  const serverHost = admitted.get("verified-a");
  assert.ok(serverHost);
  const session = sessions.get("verified-a");
  assert.ok(session);
  session.principal = { role: "host", account: "b" as AccountId };
  await waitForDisconnect(host);
  assert.equal(serverHost.data.principal, undefined);
});

test("manual host disconnect cleans up its lease timer", async (t) => {
  const leaseMs = 180;
  const { connect, lookups } = await roomFixture(t, leaseMs);
  const host = await connect("verified-a");
  const disconnected = waitForDisconnect(host);
  host.disconnect();
  await disconnected;
  const callsAtDisconnect = lookups.get("verified-a");
  await new Promise((resolve) => setTimeout(resolve, leaseMs * 2));
  assert.equal(lookups.get("verified-a"), callsAtDisconnect);
});

test("host lease disconnects when its session expires after connection", async (t) => {
  const { connect, sessions, admitted } = await roomFixture(t, 160);
  const host = await connect("verified-a");
  const serverHost = admitted.get("verified-a");
  assert.ok(serverHost);
  const session = sessions.get("verified-a");
  assert.ok(session);
  session.expiresAt = 1;
  await waitForDisconnect(host);
  assert.equal(serverHost.data.principal, undefined);
});

test("a host lookup resolving after transport close never starts a lease", async (t) => {
  const leaseMs = 160;
  const { startClient, pending, lookups } = await roomFixture(t, leaseMs);
  const delayed = deferredSession();
  pending.set("verified-a", delayed);
  const client = startClient("verified-a");
  await delayed.entered;
  client.disconnect();
  delayed.resolve({
    principal: { role: "host", account: "a" as AccountId },
    expiresAt: 2,
    revoked: false,
  });
  await new Promise((resolve) => setTimeout(resolve, leaseMs * 2));
  assert.equal(lookups.get("verified-a"), 1);
});

test("a later middleware denial never starts host revalidation", async (t) => {
  const leaseMs = 160;
  const { startClient, lookups } = await roomFixture(t, leaseMs, true);
  const client = startClient("verified-a", { denyHost: true });
  await new Promise<void>((resolve, reject) => {
    client.once("connect", () => reject(new Error("Unexpected admission.")));
    client.once("connect_error", () => resolve());
  });
  await new Promise((resolve) => setTimeout(resolve, leaseMs * 2));
  assert.equal(lookups.get("verified-a"), 1);
});

test("hosted HTTP and room flows share owner-scoped SQLite data", async (t) => {
  const { apiBase, connect, a, b, db } = await hostedRoundTripFixture(t);
  await assert.rejects(connect("verified-a", { origin: "https://attacker.test" }), /Origin not allowed/);
  const denied = await fetch(`${apiBase}/api/quiz`, { method: "POST", headers: { Origin: "https://attacker.test", Authorization: "Bearer verified-a", "Content-Type": "application/json" }, body: JSON.stringify({ id: "same" }) });
  assert.equal(denied.status, 403);
  await verifyHttpQuizOwnership(apiBase);
  const hostA = await connect("verified-a");
  const hostB = await connect("verified-b");
  const guest = await connect(undefined);
  const pin = await startOwnedRoom(hostA, hostB, send);
  await verifyGuestQuestionAndVote(hostA, guest, pin, send);
  await verifyHostResults(
    hostA,
    hostB,
    guest,
    pin,
    a,
    b,
    db,
    send,
    "Saved for A",
  );
  await verifyHttpReportOwnership(apiBase);
});

test("hosted guest PIN and rejoin token stop working when the room closes", async (t) => {
  const { connect } = await hostedRoundTripFixture(t);
  const host = await connect("verified-a");
  const guest = await connect(undefined);
  const { pin } = await send(host, "start", { id: "same" });
  assert.match(pin, /^\d{6}$/);
  assert.equal(
    (await send(guest, "join", { pin: "000000", name: "Guest" })).error,
    "Check your game PIN",
  );
  const joined = await send(guest, "join", { pin, name: "Guest" });
  assert.ok(joined.token);
  const returning = await connect(undefined);
  assert.equal(
    (await send(returning, "join", { pin, token: joined.token })).token,
    joined.token,
  );
  assert.equal((await send(host, "end", { pin, confirmed: true })).error, undefined);
  const late = await connect(undefined);
  assert.equal(
    (await send(late, "join", { pin, name: "Late" })).error,
    "Check your game PIN",
  );
  assert.equal(
    (await send(late, "join", { pin, token: joined.token })).error,
    "Check your game PIN",
  );
});

test("hosted guest joins distinguish new players, retries and invalid credentials", async (t) => {
  const { connect } = await hostedRoundTripFixture(t);
  const host = await connect("verified-a");
  const guest = await connect(undefined);
  const { pin } = await send(host, "start", { id: "same" });
  const joinKey = "a".repeat(32);
  assert.equal(
    (await send(guest, "join", { pin, name: "Guest", token: "unknown" })).error,
    "Please join again",
  );
  const joined = await send(guest, "join", { pin, name: "Guest", joinKey });
  assert.ok(joined.token);
  const returning = await connect(undefined);
  assert.equal(
    (await send(returning, "join", { pin, token: joined.token, joinKey: "invalid" })).error,
    "Invalid join key",
  );
  assert.equal(
    (await send(returning, "join", { pin, name: "Other", joinKey })).error,
    "Join key already used",
  );
  assert.equal(
    (await send(returning, "join", { pin, name: "Guest", joinKey })).token,
    joined.token,
  );
  const byToken = await connect(undefined);
  assert.equal((await send(byToken, "join", { pin, token: joined.token })).token, joined.token);
  const newcomer = await connect(undefined);
  const next = await send(newcomer, "join", { pin, name: "New player" });
  assert.ok(next.token);
  assert.notEqual(next.token, joined.token);
});

test("hosted reference serves only built frontend assets", async (t) => {
  const { apiBase } = await hostedRoundTripFixture(t);
  for (const [path, type] of [["/", "text/html"], ["/index.html", "text/html"], ["/app.js", "javascript"], ["/qr.js", "javascript"], ["/quiz-file.js", "javascript"], ["/app.css", "text/css"]]) {
    const response = await fetch(apiBase + path);
    assert.equal(response.status, 200, path);
    assert.ok(response.headers.get("content-type")?.includes(type));
    assert.equal(response.headers.get("cache-control"), "private, no-cache");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.ok(response.headers.get("content-security-policy")?.includes("connect-src 'self';"));
    const tag = response.headers.get("etag");
    assert.ok(tag);
    assert.ok((await response.text()).length);
    assert.equal((await fetch(apiBase + path, { headers: { "If-None-Match": tag } })).status, 304);
  }
  for (const path of ["/photos/secret", "/src/server.ts", "/dist/", "/unknown"]) assert.equal((await fetch(apiBase + path)).status, 404);
  const compressed = await fetch(apiBase + "/app.js", { headers: { "Accept-Encoding": "gzip" } });
  assert.equal(compressed.headers.get("content-encoding"), "gzip");
  assert.ok((await compressed.text()).length);
  const uncompressed = await fetch(apiBase + "/app.js", { headers: { "Accept-Encoding": "gzip;q=0" } });
  assert.equal(uncompressed.headers.get("content-encoding"), null);
  const head = await fetch(apiBase + "/app.js", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const invalid = await fetch(apiBase + "/app.js", { headers: { "Accept-Encoding": "gzip;q=garbage" } });
  assert.equal(invalid.headers.get("content-encoding"), null);
});

test("hosted admission keeps guest retry and reconnect in its room", async (t) => {
  const { connect } = await roomFixture(t);
  const host = await connect("verified-a");
  const guest = await connect(undefined);
  const { pin } = await send(host, "start", { id: "same" });
  assert.match(pin, /^\d{6}$/);
  assert.ok((await send(guest, "join", { pin: "bad", name: "Guest" })).error);
  let acknowledgements = 0;
  const reply = await new Promise<{ token: string }>((resolve) => {
    guest.emit("join", { pin, name: "Guest" }, (result: { token: string }) => {
      acknowledgements++;
      resolve(result);
    });
  });
  assert.ok(reply.token);
  await send(host, "active", {});
  assert.equal(acknowledgements, 1);
  guest.disconnect();
  const returning = await connect(undefined);
  assert.equal((await send(returning, "join", { pin, token: reply.token })).token, reply.token);
});


test("opt-in hosted listener routes two owners and guest reconnect", async (t) => {
  const { connect } = await hostedRoundTripFixture(t, true);
  const a = await connect("verified-a"), b = await connect("verified-b"), guest = await connect(undefined);
  const first = await send(a, "start", { id: "same" });
  const second = await send(b, "start", { id: "same" });
  assert.match(first.pin, /^\d{6}$/); assert.match(second.pin, /^\d{6}$/); assert.notEqual(first.pin, second.pin);
  assert.ok((await send(b, "resume", { pin: first.pin })).error);
  assert.ok((await send(guest, "join", { pin: "invalid", name: "Guest" })).error);
  assert.ok((await send(guest, "join", { pin: second.pin, name: "" })).error);
  let acknowledgements = 0;
  const joined = await new Promise<{token: string}>((resolve) => guest.emit("join", { pin: second.pin, name: "Guest" }, (reply: {token: string}) => { acknowledgements++; resolve(reply); }));
  assert.ok(joined.token); await send(a, "active", {}); assert.equal(acknowledgements, 1);
  guest.disconnect(); const retry = await connect(undefined);
  assert.ok((await send(retry, "join", { pin: first.pin, token: joined.token })).error);
  assert.equal((await send(retry, "join", { pin: second.pin, token: joined.token })).token, joined.token);
  await send(b, "end", { pin: second.pin, confirmed: true });
  const late = await connect(undefined); assert.ok((await send(late, "join", { pin: second.pin, name: "Late" })).error);
});


test("opt-in rooms evict disconnected idle owners but preserve active games", async (t) => {
  const { connect, roomBindings } = await hostedRoundTripFixture(t, true);
  const idle = await connect("verified-a");
  assert.equal(roomBindings.filter(owner => owner === "a").length, 1);
  idle.disconnect();
  const other = await connect("verified-b");
  const host = await connect("verified-a");
  assert.equal(roomBindings.filter(owner => owner === "a").length, 2);
  const { pin } = await send(host, "start", { id: "same" });
  host.disconnect();
  const returning = await connect("verified-a");
  assert.equal((await send(returning, "resume", { pin })).pin, pin);
  assert.equal(roomBindings.filter(owner => owner === "a").length, 2);
  await send(returning, "end", { pin, confirmed: true });
  returning.disconnect();
  const replacement = await connect("verified-a");
  assert.equal(roomBindings.filter(owner => owner === "a").length, 3);
  assert.ok((await send(replacement, "resume", { pin })).error);
  other.disconnect();
});


test("owner room capacity keeps active game and permits new owner after close", async (t) => {
  const { connect, startClient } = await hostedRoundTripFixture(t, true, 1);
  const host = await connect("verified-a");
  const { pin } = await send(host, "start", { id: "same" });
  const denied = startClient("verified-b");
  await new Promise<void>((resolve) => denied.once("disconnect", () => resolve()));
  assert.equal((await send(host, "active", {})).pin, pin);
  await send(host, "end", { pin, confirmed: true });
  host.disconnect();
  const next = await connect("verified-b");
  assert.match((await send(next, "start", { id: "same" })).pin, /^\d{6}$/);
});

test("pending report retains room until successful persistence and close", async (t) => {
  let finish!: (value: { status: "committed"; id: string }) => void;
  let persistence!: Promise<{ status: "committed"; id: string }>;
  let started!: () => void;
  const saving = new Promise<void>((resolve) => { started = resolve; });
  const { connect, startClient } = await hostedRoundTripFixture(t, true, 1, () => {
    started();
    persistence = new Promise((resolve) => { finish = resolve; });
    return persistence;
  });
  const host = await connect("verified-a"), guest = await connect(undefined);
  const { pin } = await send(host, "start", { id: "same" });
  await verifyGuestQuestionAndVote(host, guest, pin, send);
  const results = new Promise<void>((resolve) => {
    const listener = (state: State) => { if (state.phase === "results") { guest.off("state", listener); resolve(); } };
    guest.on("state", listener);
  });
  await send(host, "next", { pin, phase: "question", index: 0 });
  await results;
  host.emit("next", { pin, phase: "results", index: 0 }, () => {});
  await saving;
  assert.equal((await send(host, "end", { pin, confirmed: true })).error, "The report is being saved.");
  host.disconnect(); guest.disconnect();
  const denied = startClient("verified-b");
  await new Promise<void>((resolve) => denied.once("disconnect", () => resolve()));
  finish({ status: "committed", id: "synthetic" });
  await persistence;
  const returning = await connect("verified-a");
  assert.equal((await send(returning, "resume", { pin })).pin, pin);
  assert.equal((await send(returning, "end", { pin, confirmed: true })).error, undefined);
  returning.disconnect();
  const next = await connect("verified-b");
  assert.match((await send(next, "start", { id: "same" })).pin, /^\d{6}$/);
});


test("hosted guest admission limits failed joins and preserves the active room", async (t) => {
  const { connect } = await hostedRoundTripFixture(t, true, undefined, undefined, {connections: 4, perConnection: 2, global: 4, windowMs: 30000});
  const host = await connect("verified-a");
  const guest = await connect(undefined);
  const { pin } = await send(host, "start", { id: "same" });
  assert.ok((await send(guest, "join", { pin: "wrong", name: "Guest" })).error);
  assert.ok((await send(guest, "join", { pin, name: "" })).error);
  assert.equal((await send(guest, "join", { pin, name: "Guest" })).error, "Please try again later.");
  guest.disconnect();
  const another = await connect(undefined);
  assert.ok((await send(another, "join", { pin, name: "Guest" })).token);
  assert.equal((await send(host, "active", {})).pin, pin);
});


test("unused guest reservation expires and frees its slot", async (t) => {
  const { connect } = await hostedRoundTripFixture(t, true, undefined, undefined, { connections: 1, perConnection: 2, global: 4, windowMs: 30000 }, 100);
  const guest = await connect(undefined);
  await waitForDisconnect(guest);
  const next = await connect(undefined);
  assert.ok(next.connected);
});
