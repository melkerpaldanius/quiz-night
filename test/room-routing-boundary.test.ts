import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test, type TestContext } from "node:test";
import { Server } from "socket.io";
import { io, type Socket } from "socket.io-client";
import { createRoom } from "../src/game.ts";
import { hostedRoomDirectory } from "../src/hostedRoomDirectory.ts";
import { listenRequest } from "../src/socketRequest.ts";
import type { Socket as ServerSocket } from "socket.io";
import { composeIdentity, type AccountId } from "../src/identity.ts";
import { useHostedSocketAdmission } from "../src/hostedRoom.ts";
import { draft, question } from "./evening.ts";

function routeFirstJoin(
  socket: ServerSocket,
  lookup: (pin: string) => Room | undefined,
) {
  let listener: (...args: unknown[]) => void;
  listenRequest(
    {
      on(_event, handler) {
        listener = handler;
        socket.on("join", handler);
      },
    },
    "join",
    (body) => {
      const room = typeof body.pin === "string" ? lookup(body.pin) : undefined;
      if (!room) return { error: "Check your game PIN" };
      const reply = room.admit(socket, body);
      if (!reply.error) {
        socket.off("join", listener);
        room.connect(socket);
      }
      return reply;
    },
  );
}

type Room = ReturnType<typeof createRoom>;
function makeRooms() {
  const directory = hostedRoomDirectory<Room>();
  const byPin = { get: (pin: string) => directory.pin(pin) };
  const rooms = new Map<string, Room>();
  for (const [owner, pin] of [
    ["a", "111111"],
    ["b", "222222"],
  ]) {
    let registration: ReturnType<typeof directory.register>;
    const room = createRoom(
      (id) => draft({ id, title: owner, questions: [question()] }),
      () => ({ status: "committed", id: "report" }),
      undefined,
      undefined,
      undefined,
      (principal) =>
        !!principal &&
        typeof principal === "object" &&
        "account" in principal &&
        principal.account === owner,
      { reserve: () => registration.leases.reserve(pin) },
    );
    registration = directory.register(owner, room);
    rooms.set(owner, room);
  }
  return { rooms, byPin };
}

async function fixture(t: TestContext) {
  const server = createServer();
  const ioServer = new Server(server);
  const identity = composeIdentity({
    profile: "hosted",
    origins: ["https://quiz.test"],
    now: () => 1,
    async resolve(token) {
      if (token !== "a" && token !== "b") return;
      return {
        principal: { role: "host", account: token as AccountId },
        expiresAt: 2,
        revoked: false,
      };
    },
  });
  useHostedSocketAdmission(ioServer, identity);
  const { rooms, byPin } = makeRooms();
  ioServer.on("connection", (socket) => {
    const principal = socket.data.principal;
    if (principal?.role === "host")
      rooms.get(principal.account)?.connect(socket);
    else routeFirstJoin(socket, (pin) => byPin.get(pin));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const port = address.port;
  const clients: Socket[] = [];
  t.after(async () => {
    clients.forEach((client) => client.disconnect());
    rooms.forEach((room) => room.shutdown());
    await ioServer.close();
  });
  async function client(token?: string) {
    const result = io(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      extraHeaders: { Origin: "https://quiz.test" },
      auth: { token },
    });
    clients.push(result);
    await new Promise<void>((resolve, reject) => {
      result.once("connect", resolve);
      result.once("connect_error", reject);
    });
    return result;
  }
  return { client };
}
const send = (client: Socket, event: string, body: object) =>
  client.timeout(3000).emitWithAck(event, body);

test("first join retries and reconnects without stale PINs", async (t) => {
  const { client } = await fixture(t);
  const a = await client("a"),
    b = await client("b"),
    guest = await client();
  assert.equal((await send(a, "start", { id: "same" })).pin, "111111");
  assert.equal((await send(b, "start", { id: "same" })).pin, "222222");
  assert.equal(
    (await send(b, "resume", { pin: "111111" })).error,
    "Game unavailable",
  );
  assert.ok((await send(b, "end", { pin: "111111", confirmed: true })).error);
  assert.equal(
    (await send(guest, "join", { pin: "999999", name: "Pat" })).error,
    "Check your game PIN",
  );
  assert.ok((await send(guest, "join", { pin: "111111", name: "" })).error);
  const joined = await send(guest, "join", { pin: "222222", name: "Pat" });
  assert.equal(joined.pin, "222222");
  assert.ok(joined.token);
  assert.equal(
    (await send(guest, "next", { pin: "222222" })).error,
    "Host only",
  );
  assert.equal(
    (await send(guest, "join", { pin: "111111", name: "Pat" })).error,
    "Check your game PIN",
  );
  guest.disconnect();
  const reconnect = await client();
  assert.ok(
    (await send(reconnect, "join", { pin: "111111", token: joined.token }))
      .error,
  );
  assert.equal(
    (await send(reconnect, "join", { pin: "222222", token: joined.token })).pin,
    "222222",
  );
  await send(b, "end", { pin: "222222", confirmed: true });
  const late = await client();
  assert.equal(
    (await send(late, "join", { pin: "222222", name: "Late" })).error,
    "Check your game PIN",
  );
  assert.equal(
    (await send(late, "join", { pin: "111111", name: "Late" })).pin,
    "111111",
  );
});
