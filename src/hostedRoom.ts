import type { Server, Socket } from "socket.io";
import { games } from "./game.ts";
import type { AccountId, HostedIdentity } from "./identity.ts";
import type { LiveReportWriter } from "./liveReport.ts";
import type { AsyncQuizStorage } from "./store.ts";

// A stalled identity check cannot keep cached host authority past this lease.
const MAX_HOST_LEASE_MS = 30_000;

export type HostedSocketAdmissionOptions = { leaseMs?: number };

function boundedLeaseMs(requested?: number) {
  if (requested === undefined || !Number.isFinite(requested) || requested < 2)
    return MAX_HOST_LEASE_MS;
  return Math.min(requested, MAX_HOST_LEASE_MS);
}

function leaseHostSocket(
  socket: Socket,
  identity: HostedIdentity,
  origin: string,
  credential: string,
  account: AccountId,
  leaseMs: number,
) {
  let active = true;
  let recheck: ReturnType<typeof setTimeout> | undefined;
  let expires: ReturnType<typeof setTimeout> | undefined;
  let validUntil = performance.now() + leaseMs;
  function clear() {
    clearTimeout(recheck);
    clearTimeout(expires);
  }
  function stop() {
    if (!active) return;
    active = false;
    clear();
    socket.off("disconnect", stop);
    socket.conn.off("close", stop);
  }
  function revoke() {
    if (!active) return;
    stop();
    socket.data.principal = undefined;
    socket.disconnect(true);
  }
  function schedule() {
    clear();
    validUntil = performance.now() + leaseMs;
    // Start early so normal identity checks can renew before the hard expiry.
    recheck = setTimeout(() => void revalidate(), leaseMs / 2);
    expires = setTimeout(revoke, leaseMs);
  }
  async function revalidate() {
    try {
      const refreshed = await identity.identifyHost({ origin, credential });
      if (!active) return;
      if (performance.now() >= validUntil || refreshed !== account)
        return revoke();
      schedule();
    } catch {
      revoke();
    }
  }
  socket.once("disconnect", stop);
  socket.conn.once("close", stop);
  schedule();
}

export function useHostedSocketAdmission(
  io: Server,
  identity: HostedIdentity,
  options: HostedSocketAdmissionOptions = {},
) {
  const leaseMs = boundedLeaseMs(options.leaseMs);
  const pendingHosts = new WeakMap<
    Socket,
    { origin: string; credential: string; account: AccountId }
  >();
  io.on("connection", (socket) => {
    const pending = pendingHosts.get(socket);
    if (!pending) return;
    pendingHosts.delete(socket);
    leaseHostSocket(
      socket,
      identity,
      pending.origin,
      pending.credential,
      pending.account,
      leaseMs,
    );
  });
  io.use(async (socket, next) => {
    const origin = socket.handshake.headers.origin;
    if (!origin || !identity.allowsOrigin(origin)) {
      next(new Error("Origin not allowed."));
      return;
    }
    const credential = socket.handshake.auth.token;
    if (typeof credential !== "string" || !credential) {
      socket.data.principal = undefined;
      next();
      return;
    }
    let transportClosed = false;
    const onTransportClose = () => (transportClosed = true);
    socket.conn.once("close", onTransportClose);
    try {
      const account = await identity.identifyHost({ origin, credential });
      if (transportClosed || socket.conn.readyState !== "open") {
        next(new Error("Transport closed."));
        return;
      }
      if (!account) {
        socket.data.principal = undefined;
        next();
        return;
      }
      socket.data.principal = { role: "host", account };
      pendingHosts.set(socket, { origin, credential, account });
      next();
    } catch {
      next(new Error("Host admission failed."));
    } finally {
      socket.conn.off("close", onTransportClose);
    }
  });
}

// The owner and adapter factory are trusted room composition inputs. Socket
// middleware must validate credentials and set socket.data.principal.
export function hostedRoom(
  io: Server,
  owner: AccountId,
  bind: (owner: AccountId) => {
    quizzes: AsyncQuizStorage;
    saveReport: LiveReportWriter;
  },
) {
  if (typeof owner !== "string" || !owner)
    throw Error("Room owner is required");
  const { quizzes, saveReport } = bind(owner);
  return games(
    io,
    (id) => quizzes.get(id),
    saveReport,
    undefined,
    undefined,
    undefined,
    (principal) => {
      if (!principal || typeof principal !== "object") return false;
      return (
        "role" in principal &&
        principal.role === "host" &&
        "account" in principal &&
        principal.account === owner
      );
    },
  );
}
