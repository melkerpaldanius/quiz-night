import type { AccountId } from "./identity.ts";

// A failed lookup is not evidence that the session was revoked.
export class SessionUnavailable extends Error {
  constructor() { super("Session temporarily unavailable."); }
}

type Session = {
  user?: { id?: unknown };
  session?: { userId?: unknown; expiresAt?: unknown };
};
type Options = {
  origin: string;
  readSession: (context: {
    origin: string;
    cookie: string;
  }) => Promise<Session | undefined>;
  timeoutMs?: number;
  maxInFlight?: number;
  now?: () => number;
  monotonic?: () => number;
};

export function canonicalHostedUrl(origin: string, target: string): URL {
  const base = URL.parse(origin);
  if (
    !base ||
    base.protocol !== "https:" ||
    base.origin !== origin ||
    !target.startsWith("/") ||
    target.startsWith("//") ||
    target.includes("\\") ||
    target.includes("#")
  )
    throw new Error("Invalid hosted request target");
  const url = new URL(target, origin);
  if (url.origin !== origin) throw new Error("Invalid hosted request target");
  return url;
}

function currentAccount(
  value: Session | undefined,
  elapsed: number,
  timeout: number,
  current: number,
): AccountId | undefined {
  const id = value?.user?.id;
  const expires = value?.session?.expiresAt;
  const expiry = typeof expires === "string" ? Date.parse(expires) : NaN;
  if (
    !Number.isFinite(elapsed) ||
    elapsed < 0 ||
    elapsed >= timeout ||
    typeof id !== "string" ||
    !id ||
    value?.session?.userId !== id ||
    !Number.isFinite(expiry) ||
    !Number.isFinite(current) ||
    expiry <= current
  )
    return;
  return id as AccountId;
}

function boundedResolver(
  options: Options,
  timeout: number,
  maximum: number,
  now: () => number,
  monotonic: () => number,
) {
  let inFlight = 0;
  return async function resolve(
    cookie: string,
  ): Promise<AccountId | undefined> {
    if (inFlight >= maximum) throw new SessionUnavailable();
    const started = monotonic();
    if (!Number.isFinite(started)) throw new SessionUnavailable();
    inFlight++;
    const pending = Promise.resolve()
      .then(() => options.readSession({ origin: options.origin, cookie }))
      .then(
        (value) => {
          inFlight--;
          return value;
        },
        () => {
          inFlight--;
          throw new SessionUnavailable();
        },
      );
    let timer: number | undefined;
    try {
      const value = await Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new SessionUnavailable()), timeout);
        }),
      ]);
      const elapsed = monotonic() - started;
      if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= timeout)
        throw new SessionUnavailable();
      return currentAccount(value, elapsed, timeout, now());
    } catch {
      // Errors and overdue checks cannot grant authority.
      throw new SessionUnavailable();
    } finally {
      clearTimeout(timer);
    }
  };
}

export function hostedSessionContexts(options: Options) {
  canonicalHostedUrl(options.origin, "/");
  const timeout = options.timeoutMs ?? 1000;
  const maximum = options.maxInFlight ?? 16;
  const now = options.now ?? Date.now;
  const monotonic = options.monotonic ?? (() => performance.now());
  if (
    !Number.isFinite(timeout) ||
    timeout <= 0 ||
    timeout > 30_000 ||
    !Number.isInteger(maximum) ||
    maximum < 1 ||
    maximum > 128
  )
    throw new Error("Invalid session bounds");
  const resolve = boundedResolver(options, timeout, maximum, now, monotonic);
  return {
    // The returned closure remains server-side; no cookie enters client auth fields.
    forSocket(origin: string | undefined, cookie: string | undefined) {
      if (origin !== options.origin || !cookie || cookie.length > 8192) return;
      return () => resolve(cookie);
    },
  };
}
