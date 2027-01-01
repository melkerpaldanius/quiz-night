import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect, type Socket as Client } from "socket.io-client";
import {
  SessionUnavailable,
  canonicalHostedUrl,
  hostedSessionContexts,
} from "../src/hostedAuthContext.ts";
import { useHostedSocketAdmission } from "../src/hostedRoom.ts";
import { composeIdentity, type AccountId } from "../src/identity.ts";

const origin = "https://quiz.example.invalid";
const time = Date.now();
const expiry = new Date(time + 60_000).toISOString();

test("canonical hosted URLs use only configured origin and reject unsafe targets", () => {
  assert.equal(
    canonicalHostedUrl(origin, "/api/quiz?id=1").href,
    origin + "/api/quiz?id=1",
  );
  for (const target of [
    "//evil.example/path",
    "https://evil.example/",
    "/\\evil",
    "/path#fragment",
  ])
    assert.throws(() => canonicalHostedUrl(origin, target));
  assert.throws(() => canonicalHostedUrl("http://quiz.example.invalid", "/"));
});

function configureSockets(
  io: Server,
  contexts: ReturnType<typeof hostedSessionContexts>,
  now: () => number,
) {
  io.use(async (socket, next) => {
    const source = socket.handshake.headers.origin;
    if (source !== origin) return next(new Error("Origin not allowed"));
    const check = contexts.forSocket(source, socket.handshake.headers.cookie);
    // Test composition only: the closure and identity never enter client data.
    const identity = composeIdentity({
      profile: "hosted",
      origins: [origin],
      now,
      resolve: async () => {
        const account = await check?.();
        return account
          ? {
              principal: { role: "host" as const, account },
              expiresAt: time + 60_000,
              revoked: false,
            }
          : undefined;
      },
    });
    const account = await identity.identifyHost({
      origin,
      credential: "server-context",
    });
    socket.data.principal = account ? { role: "host", account } : undefined;
    socket.on("who", (ack) => ack(socket.data.principal?.account ?? "guest"));
    socket.on("recheck", async (ack) => {
      const nextAccount = await identity.identifyHost({
        origin,
        credential: "server-context",
      });
      if (!nextAccount || nextAccount !== account)
        socket.data.principal = undefined;
      ack(socket.data.principal?.account ?? "guest");
    });
    next();
  });
}

async function socketFixture(t: TestContext) {
  let activeA = true;
  let clock = time;
  const contexts = hostedSessionContexts({
    origin,
    now: () => clock,
    async readSession({ cookie }) {
      const id =
        cookie === "synthetic=a" && activeA
          ? "a"
          : cookie === "synthetic=b"
            ? "b"
            : "";
      return id
        ? { user: { id }, session: { userId: id, expiresAt: expiry } }
        : undefined;
    },
  });
  const server = createServer();
  const io = new Server(server);
  configureSockets(io, contexts, () => clock);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No local port");
  const port = address.port;
  const clients: Client[] = [];
  t.after(async () => {
    for (const client of clients) client.disconnect();
    await new Promise<void>((resolve) => io.close(() => resolve()));
  });
  async function open(cookie?: string, source = origin) {
    const client = connect(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      reconnection: false,
      auth: { token: "forged", role: "host", account: "a" },
      extraHeaders: { Origin: source, ...(cookie && { Cookie: cookie }) },
    });
    clients.push(client);
    await new Promise<void>((resolve, reject) => {
      client.once("connect", resolve);
      client.once("connect_error", reject);
    });
    return client;
  }
  return {
    open,
    revokeA: () => {
      activeA = false;
    },
    expire: () => {
      clock = time + 60_000;
    },
  };
}

test("timed-out shared lookup cannot grant late authority and keeps its slot", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release!: (value: {
    user: { id: string };
    session: { userId: string; expiresAt: string };
  }) => void;
  const pending = new Promise<{
    user: { id: string };
    session: { userId: string; expiresAt: string };
  }>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const contexts = hostedSessionContexts({
    origin,
    maxInFlight: 2,
    timeoutMs: 10,
    now: () => time,
    monotonic: () => 0,
    readSession: async () => {
      calls++;
      return pending;
    },
  });
  const check = contexts.forSocket(origin, "synthetic=a")!;
  const first = assert.rejects(check(), SessionUnavailable);
  const second = assert.rejects(check(true), SessionUnavailable);
  await Promise.resolve();
  t.mock.timers.tick(10);
  await Promise.all([first, second]);
  await assert.rejects(check(), SessionUnavailable);
  await assert.rejects(
    contexts.forSocket(origin, "synthetic=b")!(),
    SessionUnavailable,
  );
  assert.equal(calls, 1);
  release({ user: { id: "a" }, session: { userId: "a", expiresAt: expiry } });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(await check(), "a");
  assert.equal(calls, 2);
});

test("socket seam binds two owners, leaves guest anonymous and rechecks revoked session", async (t) => {
  const { open, revokeA, expire } = await socketFixture(t);
  const [a, b, guest] = await Promise.all([
    open("synthetic=a"),
    open("synthetic=b"),
    open(),
  ]);
  assert.equal(await a.timeout(1000).emitWithAck("who"), "a");
  assert.equal(await b.timeout(1000).emitWithAck("who"), "b");
  assert.equal(await guest.timeout(1000).emitWithAck("who"), "guest");
  await assert.rejects(
    open("synthetic=a", "https://elsewhere.example.invalid"),
  );
  revokeA();
  assert.equal(await a.timeout(1000).emitWithAck("recheck"), "guest");
  assert.equal(await b.timeout(1000).emitWithAck("recheck"), "b");
  expire();
  assert.equal(await b.timeout(1000).emitWithAck("recheck"), "guest");
});

test("in-flight limit remains occupied after timeout until lookup settles", async () => {
  let release!: (value: {
    user: { id: string };
    session: { userId: string; expiresAt: string };
  }) => void;
  let count = 0;
  const pending = new Promise<{
    user: { id: string };
    session: { userId: string; expiresAt: string };
  }>((resolve) => {
    release = resolve;
  });
  const contexts = hostedSessionContexts({
    origin,
    maxInFlight: 1,
    timeoutMs: 5,
    now: () => time,
    readSession: async () => {
      count++;
      return pending;
    },
  });
  const check = contexts.forSocket(origin, "synthetic=a")!;
  await assert.rejects(check(), SessionUnavailable);
  await assert.rejects(check(), SessionUnavailable);
  assert.equal(count, 1);
  release({ user: { id: "a" }, session: { userId: "a", expiresAt: expiry } });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(await check(), "a");
  assert.equal(count, 2);
});

test("new session checks leave capacity for verified host renewal", async () => {
  let release!: (value: undefined) => void;
  const pending = new Promise<undefined>((resolve) => { release = resolve; });
  let calls = 0;
  const contexts = hostedSessionContexts({
    origin,
    maxInFlight: 4,
    timeoutMs: 500,
    readSession: async () => { calls++; return pending; },
  });
  const check = contexts.forSocket(origin, "synthetic")!;
  const first = check();
  const second = contexts.forSocket(origin, "synthetic=2")!();
  await new Promise<void>((resolve) => setImmediate(resolve));
  await assert.rejects(contexts.forSocket(origin, "synthetic=3")!(), SessionUnavailable);
  const renewal = contexts.forSocket(origin, "synthetic=4")!(true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(calls, 3);
  release(undefined);
  await Promise.all([first, second, renewal]);
});

test("invalid sessions differ from temporarily unavailable session checks", async () => {
  let available = true;
  const contexts = hostedSessionContexts({
    origin,
    async readSession() {
      if (!available) throw Error("synthetic provider unavailable");
      return undefined;
    },
  });
  const check = contexts.forSocket(origin, "synthetic")!;
  assert.equal(await check(), undefined);
  available = false;
  await assert.rejects(check(), SessionUnavailable);
});

test("cookie host admission fails closed and retries unavailable lease checks", { timeout: 4000 }, async (t) => {
  const server = createServer(), io = new Server(server);
  const identity = composeIdentity({ profile: "hosted", origins: [origin], now: Date.now, resolve: async () => undefined });
  let mode: "valid" | "invalid" | "unavailable" = "valid";
  let rechecked!: () => void;
  const retried = new Promise<void>((resolve) => { rechecked = resolve; });
  let checks = 0;
  useHostedSocketAdmission(io, identity, {
    leaseMs: 400,
    checkForSocket(socket) {
      if (socket.handshake.auth.intent !== "host" || !socket.handshake.headers.cookie) return;
      return async () => {
        checks++;
        if (checks === 3) { mode = "valid"; rechecked(); }
        if (mode === "unavailable") throw new SessionUnavailable();
        return mode === "valid" ? "a" as AccountId : undefined;
      };
    },
  });
  io.on("connection", (socket) => socket.on("who", (ack) => ack(socket.data.principal?.account ?? "guest")));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port");
  const port = address.port;
  const clients: Client[] = [];
  t.after(async () => { clients.forEach((client) => client.disconnect()); await new Promise<void>((resolve) => io.close(() => resolve())); });
  const client = (intent: string, cookie = "synthetic") => {
    const socket = connect(`http://127.0.0.1:${port}`, { transports: ["websocket"], reconnection: false, auth: { intent }, extraHeaders: { Origin: origin, Cookie: cookie } });
    clients.push(socket);
    return socket;
  };
  const host = client("host");
  await new Promise<void>((resolve, reject) => { host.once("connect", resolve); host.once("connect_error", reject); });
  assert.equal(await host.timeout(1000).emitWithAck("who"), "a");
  mode = "unavailable";
  const disconnected = new Promise<void>((resolve) => host.once("disconnect", () => resolve()));
  await retried;
  assert.equal(await host.timeout(1000).emitWithAck("who"), "a");
  mode = "unavailable";
  await disconnected;
  const unavailable = client("host");
  await assert.rejects(new Promise<void>((resolve, reject) => { unavailable.once("connect", resolve); unavailable.once("connect_error", reject); }), /temporarily unavailable/);
  mode = "invalid";
  const invalid = client("host");
  await assert.rejects(new Promise<void>((resolve, reject) => { invalid.once("connect", resolve); invalid.once("connect_error", reject); }), /Host admission failed/);
  const noCookie = client("host", "");
  await assert.rejects(new Promise<void>((resolve, reject) => { noCookie.once("connect", resolve); noCookie.once("connect_error", reject); }), /Host admission failed/);
  const guest = client("guest");
  await new Promise<void>((resolve, reject) => { guest.once("connect", resolve); guest.once("connect_error", reject); });
  assert.equal(await guest.timeout(1000).emitWithAck("who"), "guest");
});

test("admission and renewal share in-flight checks and recheck after settlement", async () => {
  const snapshot = { user: { id: "a" }, session: { userId: "a", expiresAt: expiry } };
  const lookup = Promise.withResolvers<typeof snapshot>();
  const calls: boolean[] = [];
  const contexts = hostedSessionContexts({
    origin,
    maxInFlight: 2,
    now: () => time,
    readSession: async ({ renewal }) => {
      calls.push(renewal);
      return calls.length === 1 ? lookup.promise : undefined;
    },
  });
  const check = contexts.forSocket(origin, "synthetic=a")!;
  const renewal = check(true);
  const admission = check();
  lookup.resolve(snapshot);
  assert.deepEqual(await Promise.all([renewal, admission]), ["a", "a"]);
  assert.deepEqual(calls, [true]);
  assert.equal(await check(), undefined);
  assert.deepEqual(calls, [true, false]);
});

test("shared session lookups bound ordinary waiters and leave room for renewal", async () => {
  const snapshot = { user: { id: "a" }, session: { userId: "a", expiresAt: expiry } };
  const lookup = Promise.withResolvers<typeof snapshot>();
  const contexts = hostedSessionContexts({
    origin,
    maxInFlight: 4,
    now: () => time,
    readSession: () => lookup.promise,
  });
  const check = contexts.forSocket(origin, "synthetic=a")!;
  const ordinary = [check(), check()];
  const overflow = assert.rejects(check(), SessionUnavailable);
  const renewals = [check(true), check(true)];
  const full = assert.rejects(check(true), SessionUnavailable);
  lookup.resolve(snapshot);
  await Promise.all([overflow, full]);
  assert.deepEqual(await Promise.all([...ordinary, ...renewals]), ["a", "a", "a", "a"]);
});
