import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect, type Socket } from "socket.io-client";
import { hostedSessionContexts } from "../src/hostedAuthContext.ts";
import { useHostedSocketAdmission } from "../src/hostedRoom.ts";
import { composeIdentity } from "../src/identity.ts";

async function connectClients(port: number, origin: string) {
  const clients = [
    connect(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      reconnection: false,
      extraHeaders: { Origin: origin, Cookie: "synthetic=a" },
    }),
    connect(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      reconnection: false,
      extraHeaders: { Origin: origin, Cookie: "synthetic=b" },
    }),
    connect(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      reconnection: false,
      auth: { account: "a", role: "host" },
      extraHeaders: { Origin: origin },
    }),
  ];
  await Promise.all(
    clients.map(
      (client) =>
        new Promise<void>((resolve, reject) => {
          client.once("connect", resolve);
          client.once("connect_error", reject);
        }),
    ),
  );
  return clients;
}

async function rejectWrongOrigin(port: number) {
  const client = connect(`http://127.0.0.1:${port}`, {
    transports: ["websocket"],
    reconnection: false,
    extraHeaders: {
      Origin: "https://other.example.invalid",
      Cookie: "synthetic=a",
    },
  });
  try {
    await assert.rejects(
      new Promise<void>((resolve, reject) => {
        client.once("connect", resolve);
        client.once("connect_error", reject);
      }),
      /Origin not allowed/,
    );
  } finally {
    client.disconnect();
  }
}

async function verifyLease(
  clients: Socket[],
  revoke: () => void,
  expire: () => void,
) {
  assert.equal(await clients[0].timeout(1000).emitWithAck("who"), "a");
  assert.equal(await clients[1].timeout(1000).emitWithAck("who"), "b");
  assert.equal(await clients[2].timeout(1000).emitWithAck("who"), "guest");
  const disconnected = new Promise<void>((resolve) =>
    clients[0].once("disconnect", () => resolve()),
  );
  revoke();
  await disconnected;
  assert.equal(await clients[1].timeout(1000).emitWithAck("who"), "b");
  const expired = new Promise<void>((resolve) =>
    clients[1].once("disconnect", () => resolve()),
  );
  expire();
  await expired;
  assert.equal(await clients[2].timeout(1000).emitWithAck("who"), "guest");
}

test(
  "real admission accepts cookie owner and keeps guests anonymous",
  { timeout: 3000 },
  async (t) => {
    const origin = "https://quiz.example.invalid";
    let active = true;
    let clock = Date.now();
    const expiry = new Date(clock + 60_000).toISOString();
    const contexts = hostedSessionContexts({
      origin,
      now: () => clock,
      async readSession({ cookie }) {
        const id =
          cookie === "synthetic=a" && active
            ? "a"
            : cookie === "synthetic=b"
              ? "b"
              : "";
        return id
          ? { user: { id }, session: { userId: id, expiresAt: expiry } }
          : undefined;
      },
    });
    const server = createServer(),
      io = new Server(server);
    const identity = composeIdentity({
      profile: "hosted",
      origins: [origin],
      now: Date.now,
      resolve: async () => undefined,
    });
    useHostedSocketAdmission(io, identity, {
      leaseMs: 30,
      checkForSocket: (socket, source) =>
        contexts.forSocket(source, socket.handshake.headers.cookie),
    });
    io.on("connection", (socket) => {
      socket.on("who", (ack) => ack(socket.data.principal?.account ?? "guest"));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string") throw Error("No port");
    const clients = await connectClients(address.port, origin);
    await rejectWrongOrigin(address.port);
    t.after(async () => {
      for (const client of clients) client.disconnect();
      await new Promise<void>((resolve) => io.close(() => resolve()));
    });
    await verifyLease(
      clients,
      () => {
        active = false;
      },
      () => {
        clock += 60_000;
      },
    );
  },
);

test("polling without Origin accepts only configured same-origin browser requests", async (t) => {
  const server = createServer(), io = new Server(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port");
  const port = address.port;
  const origin = `https://127.0.0.1:${port}`;
  const contexts = hostedSessionContexts({ origin, async readSession({ cookie }) {
    return cookie === "synthetic=a"
      ? { user: { id: "a" }, session: { userId: "a", expiresAt: new Date(Date.now() + 60_000).toISOString() } }
      : undefined;
  } });
  const identity = composeIdentity({ profile: "hosted", origins: [origin], now: Date.now, resolve: async () => undefined });
  useHostedSocketAdmission(io, identity, { pollingOrigin: origin, checkForSocket(socket, source) {
    if (socket.handshake.auth.intent !== "host" || socket.handshake.auth.token !== undefined) return;
    return contexts.forSocket(source, socket.handshake.headers.cookie);
  } });
  io.on("connection", socket => socket.on("who", ack => ack(socket.data.principal?.account ?? "guest")));
  const clients: Socket[] = [];
  t.after(async () => { clients.forEach(client => client.disconnect()); await new Promise<void>(resolve => io.close(() => resolve())); });
  function client(headers: Record<string, string>, intent: string, transport: "polling" | "websocket" = "polling") {
    const socket = connect(`http://127.0.0.1:${port}`, { transports: [transport], reconnection: false, auth: { intent }, extraHeaders: headers });
    clients.push(socket);
    return socket;
  }
  const headers = { "Sec-Fetch-Site": "same-origin", Cookie: "synthetic=a" };
  for (const [intent, expected] of [["host", "a"], ["guest", "guest"]]) {
    const socket = client(headers, intent);
    await new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("connect_error", reject); });
    assert.equal(await socket.timeout(1000).emitWithAck("who"), expected);
  }
  const wrongHeaders: Record<string, string>[] = [{ Cookie: "synthetic=a" }, { ...headers, "Sec-Fetch-Site": "cross-site" }, { ...headers, Origin: "https://other.example.invalid" }];
  for (const bad of wrongHeaders) {
    const socket = client(bad, "host");
    await assert.rejects(new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("connect_error", reject); }), /Origin not allowed/);
  }
  const websocket = client(headers, "host", "websocket");
  await assert.rejects(new Promise<void>((resolve, reject) => { websocket.once("connect", resolve); websocket.once("connect_error", reject); }), /Origin not allowed/);
});


test("polling rejects a browser host different from configured authority", async (t) => {
  const origin = "https://quiz.example.invalid";
  const server = createServer(), io = new Server(server);
  const identity = composeIdentity({ profile: "hosted", origins: [origin], now: Date.now, resolve: async () => undefined });
  useHostedSocketAdmission(io, identity, { pollingOrigin: origin });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port");
  const socket = connect(`http://127.0.0.1:${address.port}`, { transports: ["polling"], reconnection: false, extraHeaders: { "Sec-Fetch-Site": "same-origin" } });
  t.after(async () => { socket.disconnect(); await new Promise<void>(resolve => io.close(() => resolve())); });
  await assert.rejects(new Promise<void>((resolve, reject) => { socket.once("connect", resolve); socket.once("connect_error", reject); }), /Origin not allowed/);
});
