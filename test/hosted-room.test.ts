import assert from "node:assert/strict";
import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { Server, type Socket as ServerSocket } from "socket.io";
import { io, type Socket } from "socket.io-client";
import { hostedRoom, useHostedSocketAdmission } from "../src/hostedRoom.ts";
import { createHostedApi } from "../src/api.ts";
import { hostedHttpHandler } from "../src/hostedHttp.ts";
import { asyncQuizStorage, OwnerScopedStore } from "../src/store.ts";
import { ownerScopedReports } from "../src/liveReportStorage.ts";
import { scopedSessions } from "../src/submissions.ts";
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

function trustRoomHosts(server: Server, leaseMs: number) {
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
  useHostedSocketAdmission(server, identity, { leaseMs });
  return { identity, sessions, pending, unavailable, lookups };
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

function webRequest(incoming: IncomingMessage) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers))
    if (value !== undefined)
      headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  const method = incoming.method ?? "GET";
  const body =
    method === "GET" || method === "HEAD"
      ? undefined
      : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>);
  return new Request(
    new URL(incoming.url ?? "/", `http://${headers.get("host")}`),
    {
      method,
      headers,
      ...(body && { body, duplex: "half" as const }),
    },
  );
}

async function forwardHostedRequest(
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  handle: ReturnType<typeof hostedHttpHandler>,
) {
  try {
    const response = await handle(webRequest(incoming));
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    outgoing.destroy(
      error instanceof Error ? error : new Error("HTTP bridge failed"),
    );
  }
}

async function hostedRoundTripFixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "quiz-hosted-roundtrip-"));
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const { a, b } = createStores(dir);
  const socketHttp = createServer();
  const socketServer = new Server(socketHttp);
  const { identity } = trustRoomHosts(socketServer, 30_000);
  registerHostedRoom(socketServer, a, b, db, []);
  const sessions = scopedSessions(db, a);
  const api = createHostedApi({
    identity,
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
  const handle = hostedHttpHandler(api);
  const apiHttp = createServer((incoming, outgoing) => {
    void forwardHostedRequest(incoming, outgoing, handle);
  });
  socketHttp.listen(0, "127.0.0.1");
  apiHttp.listen(0, "127.0.0.1");
  await Promise.all([
    once(socketHttp, "listening"),
    once(apiHttp, "listening"),
  ]);
  const socketAddress = socketHttp.address();
  const apiAddress = apiHttp.address();
  assert.ok(socketAddress && typeof socketAddress === "object");
  assert.ok(apiAddress && typeof apiAddress === "object");
  const clients: Socket[] = [];
  t.after(async () => {
    clients.forEach((client) => client.disconnect());
    await Promise.all([
      new Promise<void>((resolve) => socketServer.close(() => resolve())),
      new Promise<void>((resolve, reject) =>
        apiHttp.close((error) => (error ? reject(error) : resolve())),
      ),
    ]);
    a.close();
    b.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    apiBase: `http://127.0.0.1:${apiAddress.port}`,
    connect: (token: string | undefined) =>
      connectRoomClient(startRoomClient(socketAddress.port, clients, token)),
    a,
    b,
    db,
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
