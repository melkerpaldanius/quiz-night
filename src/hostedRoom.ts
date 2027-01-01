import type { Server, Socket } from "socket.io";
import { games } from "./game.ts";
import type { AccountId, HostedIdentity } from "./identity.ts";
import type { LiveReportWriter } from "./liveReport.ts";
import type { AsyncQuizStorage } from "./store.ts";
import { SessionUnavailable } from "./hostedAuthContext.ts";

// A stalled identity check cannot keep cached host authority past this lease.
const MAX_HOST_LEASE_MS = 30_000;

type HostCheck = () => Promise<AccountId | undefined>;
export type HostedSocketAdmissionOptions = {
  leaseMs?: number;
  pollingOrigin?: string;
  checkForSocket?: (socket: Socket, origin: string) => HostCheck | undefined;
};

function boundedLeaseMs(requested?: number) {
  if (requested === undefined || !Number.isFinite(requested) || requested < 2)
    return MAX_HOST_LEASE_MS;
  return Math.min(requested, MAX_HOST_LEASE_MS);
}

function leaseHostSocket(
  socket: Socket,
  check: HostCheck,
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
      const refreshed = await check();
      if (!active) return;
      if (performance.now() >= validUntil || refreshed !== account)
        return revoke();
      schedule();
    } catch (error) {
      if (!active) return;
      if (!(error instanceof SessionUnavailable)) return revoke();
      const remaining = validUntil - performance.now();
      if (remaining <= 0) return revoke();
      // Retain the original expiry timer; a retry cannot extend authority.
      recheck = setTimeout(() => void revalidate(), Math.min(1000, Math.max(25, remaining / 2)));
    }
  }
  socket.once("disconnect", stop);
  socket.conn.once("close", stop);
  schedule();
}

function socketOrigin(socket: Socket, configured?: string) {
  const supplied = socket.handshake.headers.origin;
  if (supplied !== undefined) return supplied;
  if (!configured || socket.conn.transport.name !== "polling" ||
      socket.handshake.headers["sec-fetch-site"] !== "same-origin") return;
  const url = URL.parse(configured);
  if (!url || url.protocol !== "https:" || url.origin !== configured ||
      socket.handshake.headers.host !== url.host) return;
  return configured;
}

export function useHostedSocketAdmission(
  io: Server,
  identity: HostedIdentity,
  options: HostedSocketAdmissionOptions = {},
) {
  const leaseMs = boundedLeaseMs(options.leaseMs);
  const pendingHosts = new WeakMap<
    Socket,
    { check: HostCheck; account: AccountId }
  >();
  io.on("connection", (socket) => {
    const pending = pendingHosts.get(socket);
    if (!pending) return;
    pendingHosts.delete(socket);
    leaseHostSocket(socket, pending.check, pending.account, leaseMs);
  });
  io.use(async (socket, next) => {
    const origin = socketOrigin(socket, options.pollingOrigin);
    if (!origin || !identity.allowsOrigin(origin)) {
      next(new Error("Origin not allowed."));
      return;
    }
    let transportClosed = false;
    const onTransportClose = () => (transportClosed = true);
    socket.conn.once("close", onTransportClose);
    try {
      const credential = socket.handshake.auth.token;
      const requiresHost = !!options.checkForSocket && socket.handshake.auth.intent === "host";
      const check = options.checkForSocket
        ? options.checkForSocket(socket, origin)
        : typeof credential === "string" && credential
          ? () => identity.identifyHost({ origin, credential })
          : undefined;
      const account = check ? await check() : undefined;
      if (transportClosed || socket.conn.readyState !== "open") {
        next(new Error("Transport closed."));
        return;
      }
      if (!check || typeof account !== "string" || !account) {
        if (requiresHost) return next(new Error("Host admission failed."));
        socket.data.principal = undefined;
        next();
        return;
      }
      socket.data.principal = { role: "host", account };
      pendingHosts.set(socket, { check, account });
      next();
    } catch (error) {
      next(new Error(error instanceof SessionUnavailable
        ? "Host session temporarily unavailable."
        : "Host admission failed."));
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
