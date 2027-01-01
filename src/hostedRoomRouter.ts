import type { Server, Socket } from "socket.io";
import { createRoom } from "./game.ts";
import { hostedRoomDirectory } from "./hostedRoomDirectory.ts";
import { hostedGuestAdmission } from "./hostedGuestAdmission.ts";
import { listenRequest } from "./socketRequest.ts";
import type { AccountId } from "./identity.ts";
import type { hostedRoom } from "./hostedRoom.ts";

type Room = ReturnType<typeof createRoom>;
type Registration = { room: Room; close(): void; sockets: Set<Socket> };
export function hostedRoomRouter(
  io: Server,
  bind: Parameters<typeof hostedRoom>[2],
  maxRooms = 128,
  limits?: Parameters<typeof hostedGuestAdmission>[1],
  waitMs = 30000,
) {
  if (!Number.isInteger(maxRooms) || maxRooms < 1 || maxRooms > 128)
    throw Error("Invalid room capacity");
  if (
    limits &&
    (limits.connections > 4096 ||
      limits.perConnection > 100 ||
      limits.global > 10000 ||
      limits.windowMs > 300000)
  )
    throw Error("Hosted guest admission limits exceed bounds");
  if (!Number.isSafeInteger(waitMs) || waitMs < 1 || waitMs > 300000)
    throw Error("Invalid hosted guest wait limit");
  const admission = hostedGuestAdmission(undefined, limits);
  const directory = hostedRoomDirectory<Room>();
  const registrations = new Map<string, Registration>();
  const sockets = new Set<Socket>();
  let closed = false;
  const attach = (room: Room, socket: Socket) =>
    bindSocket(registrations, room, socket);
  function connection(socket: Socket) {
    if (closed) {
      socket.disconnect(true);
      return;
    }
    sockets.add(socket);
    socket.once("disconnect", () => sockets.delete(socket));
    routeConnection(
      socket,
      directory,
      registrations,
      bind,
      attach,
      maxRooms,
      admission,
      waitMs,
    );
  }
  io.on("connection", connection);
  function shutdown() {
    if (closed) return;
    closed = true;
    io.off("connection", connection);
    for (const socket of sockets) socket.disconnect(true);
    sockets.clear();
    for (const { room, close } of registrations.values()) {
      room.shutdown();
      close();
    }
    registrations.clear();
  }
  io.httpServer.once("close", shutdown);
  return { shutdown };
}

function firstJoin(
  socket: Socket,
  lookup: (pin: string) => Room | undefined,
  bind: (room: Room, socket: Socket) => void,
  waitMs: number,
  reservation: NonNullable<
    ReturnType<ReturnType<typeof hostedGuestAdmission>["open"]>
  >,
) {
  const expiry = setTimeout(() => {
    reservation.release();
    socket.disconnect(true);
  }, waitMs);
  expiry.unref();
  const cleanup = () => {
    clearTimeout(expiry);
    reservation.release();
  };
  socket.once("disconnect", cleanup);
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
      const reconnect = body.token !== undefined;
      const result = reservation.attempt(
        () => {
          const attempt = checkGuest(socket, body, lookup, reconnect);
          return {
            joined: !attempt.reply.error,
            value: attempt,
            badPin: attempt.badPin,
          };
        },
        reconnect ? "reconnect" : "fresh",
      );
      if (result.status !== "checked")
        return { error: "Please try again later." };
      const { room, reply } = result.value;
      if (room && !reply.error) {
        cleanup();
        socket.off("disconnect", cleanup);
        socket.off("join", listener);
        bind(room, socket);
      }
      return reply;
    },
  );
}

function checkGuest(
  socket: Socket,
  body: Record<string, unknown>,
  lookup: (pin: string) => Room | undefined,
  reconnect: boolean,
) {
  const { pin, token } = body;
  const room = typeof pin === "string" ? lookup(pin) : undefined;
  if (reconnect) {
    // Explicit token only: no fallback to a fresh join or join-key retry.
    const reply =
      token && typeof token === "string"
        ? room?.admit(socket, { pin, token })
        : undefined;
    // Failed reconnects reveal nothing about whether the PIN is active.
    return {
      room,
      reply: reply && !reply.error ? reply : { error: "Please join again" },
      badPin: false,
    };
  }
  return {
    room,
    reply: room?.admit(socket, body) ?? { error: "Check your game PIN" },
    badPin: !room,
  };
}

function ownerRoom(
  owner: AccountId,
  directory: ReturnType<typeof hostedRoomDirectory<Room>>,
  registrations: Map<string, Registration>,
  bind: Parameters<typeof hostedRoom>[2],
  evictIdle: () => void,
  maxRooms: number,
) {
  const existing = directory.owner(owner);
  if (existing) return existing;
  evictIdle();
  if (registrations.size >= maxRooms) throw Error("Room capacity reached");
  const { quizzes, saveReport } = bind(owner);
  let lease: ReturnType<typeof directory.register>;
  const room = createRoom(
    (id) => quizzes.get(id),
    saveReport,
    undefined,
    undefined,
    undefined,
    (principal) =>
      !!principal &&
      typeof principal === "object" &&
      "role" in principal &&
      principal.role === "host" &&
      "account" in principal &&
      principal.account === owner,
    { reserve: (pin) => lease.leases.reserve(pin) },
  );
  lease = directory.register(owner, room);
  registrations.set(owner, { room, close: lease.close, sockets: new Set() });
  return room;
}

function evictIdle(registrations: Map<string, Registration>) {
  for (const [owner, item] of registrations) {
    if (item.sockets.size || !item.room.isIdle()) continue;
    item.room.shutdown();
    item.close();
    registrations.delete(owner);
  }
}

function bindSocket(
  registrations: Map<string, Registration>,
  room: Room,
  socket: Socket,
) {
  const item = [...registrations.values()].find((entry) => entry.room === room);
  if (!item) {
    socket.disconnect(true);
    return;
  }
  item.sockets.add(socket);
  room.connect(socket);
  socket.once("disconnect", () => {
    item.sockets.delete(socket);
    evictIdle(registrations);
  });
}

function routeConnection(
  socket: Socket,
  directory: ReturnType<typeof hostedRoomDirectory<Room>>,
  registrations: Map<string, Registration>,
  bind: Parameters<typeof hostedRoom>[2],
  attach: (room: Room, socket: Socket) => void,
  maxRooms: number,
  admission: ReturnType<typeof hostedGuestAdmission>,
  waitMs: number,
) {
  const principal = socket.data.principal;
  if (
    principal?.role === "host" &&
    typeof principal.account === "string" &&
    principal.account
  ) {
    try {
      attach(
        ownerRoom(
          principal.account as AccountId,
          directory,
          registrations,
          bind,
          () => evictIdle(registrations),
          maxRooms,
        ),
        socket,
      );
    } catch {
      // Never expose storage or room construction errors to a client.
      socket.disconnect(true);
    }
  } else {
    const reservation = admission.open();
    if (!reservation) {
      socket.disconnect(true);
      return;
    }
    firstJoin(socket, directory.pin, attach, waitMs, reservation);
  }
}
