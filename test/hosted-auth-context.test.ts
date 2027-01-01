import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect, type Socket as Client } from "socket.io-client";
import {
  canonicalHostedUrl,
  hostedSessionContexts,
} from "../src/hostedAuthContext.ts";
import { composeIdentity } from "../src/identity.ts";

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
  assert.equal(await check(), undefined);
  assert.equal(await check(), undefined);
  assert.equal(count, 1);
  release({ user: { id: "a" }, session: { userId: "a", expiresAt: expiry } });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(await check(), "a");
  assert.equal(count, 2);
});
