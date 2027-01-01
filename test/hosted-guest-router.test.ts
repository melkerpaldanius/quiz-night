import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import { Server } from "socket.io";
import { io } from "socket.io-client";
import { hostedRoomRouter } from "../src/hostedRoomRouter.ts";
import { draft } from "./evening.ts";

async function fixture(t: TestContext, waitMs = 30_000) {
  const http = createServer();
  const server = new Server(http);
  const clients: ReturnType<typeof io>[] = [];
  t.after(async () => {
    clients.forEach((client) => client.disconnect());
    await server.close();
  });
  server.use((socket, next) => {
    if (socket.handshake.auth.fixtureHost === true)
      socket.data.principal = { role: "host", account: "fixture-owner" };
    next();
  });
  hostedRoomRouter(
    server,
    () => ({
      quizzes: {
        get: async () => draft(),
        cover: async () => undefined,
        list: async () => [],
        legacyList: async () => [],
        saveIfVersion: async () => undefined,
        deleteIfVersion: async () => false,
      },
      saveReport: () => ({ status: "committed", id: "report" }),
    }),
    1,
    { connections: 8, perConnection: 3, global: 1, windowMs: 30_000 },
    waitMs,
  );
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address === "object");
  return async (fixtureHost = false) => {
    const socket = io("http://127.0.0.1:" + address.port, {
      transports: ["websocket"],
      auth: { fixtureHost },
      reconnection: false,
      timeout: 3000,
    });
    clients.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return {
      send: (event: string, body: object) =>
        socket.timeout(3000).emitWithAck(event, body),
      disconnect: () => socket.disconnect(),
      socket,
    };
  };
}

test("fresh PIN failures do not block verified reconnects", async (t) => {
  const client = await fixture(t);
  const { send: host } = await client(true);
  const { pin } = await host("start", { id: "a" });
  assert.match(pin, /^\d{6}$/);
  const { send: guest, disconnect } = await client();
  assert.ok((await guest("join", { pin, name: "" })).error);
  const { token } = await guest("join", { pin, name: "Pat" });
  assert.ok(
    token,
    "an ordinary room rejection does not exhaust the PIN budget",
  );

  disconnect();
  const otherPin = pin === "000000" ? "000001" : "000000";
  const { send: fresh } = await client();
  assert.equal(
    (await fresh("join", { pin: otherPin, name: "Kim" })).error,
    "Check your game PIN",
  );
  assert.equal(
    (await fresh("join", { pin, name: "Kim" })).error,
    "Please try again later.",
  );

  const { send: returning } = await client();
  const rejected = { error: "Please join again" };
  assert.deepEqual(
    await returning("join", { pin, token: "invalid", name: "Kim" }),
    rejected,
  );
  assert.deepEqual(await returning("join", { pin: otherPin, token }), rejected);
  assert.deepEqual(await returning("join", { pin, token }), { pin, token });
});


function waitForSocket(socket: ReturnType<typeof io>, event: "connect" | "disconnect") {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error("Socket event timed out")), 3000);
    function finish(error?: Error) {
      clearTimeout(timer);
      socket.off(event, onEvent);
      socket.off("connect_error", onError);
      if (error) reject(error); else resolve();
    }
    function onEvent() { finish(); }
    function onError(error: Error) { finish(error); }
    socket.once(event, onEvent);
    socket.once("connect_error", onError);
  });
}

test("a guest may reconnect and join after its waiting reservation expires", async (t) => {
  const client = await fixture(t, 200);
  const host = await client(true);
  const { pin } = await host.send("start", { id: "a" });
  const guest = await client();
  await waitForSocket(guest.socket, "disconnect");
  const connected = waitForSocket(guest.socket, "connect");
  guest.socket.connect();
  await connected;
  const { token } = await guest.send("join", { pin, name: "Pat" });
  assert.ok(token);
  guest.disconnect();
  const returning = await client();
  assert.deepEqual(await returning.send("join", { pin, token }), { pin, token });
});
