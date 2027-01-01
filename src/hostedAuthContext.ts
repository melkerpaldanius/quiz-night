import { SessionUnavailable, type AccountId } from "./identity.ts";
export { SessionUnavailable } from "./identity.ts";

type Session = {
  user?: { id?: unknown };
  session?: { userId?: unknown; expiresAt?: unknown };
};
// Return the provider session identity, undefined if absent, or null if ambiguous.
export type SessionCookieSelector = (cookie: string) => string | null | undefined;

type Options = {
  origin: string;
  selectSessionCookie?: SessionCookieSelector;
  readSession: (context: {
    origin: string;
    cookie: string;
    renewal: boolean;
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
  current: number,
): AccountId | undefined {
  const id = value?.user?.id;
  const expires = value?.session?.expiresAt;
  const expiry = typeof expires === "string" ? Date.parse(expires) : NaN;
  if (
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

async function finishCheck(
  pending: Promise<Session | undefined>,
  started: number,
  timeout: number,
  now: () => number,
  monotonic: () => number,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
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
    return currentAccount(value, now());
  } catch {
    // Errors and overdue checks cannot grant authority.
    throw new SessionUnavailable();
  } finally {
    clearTimeout(timer);
  }
}

function trackCheck(
  pending: Promise<Session | undefined>,
  result: Promise<AccountId | undefined>,
  remove: () => void,
) {
  let invalidated = false;
  let providerDone = false;
  let resultDone = false;
  function providerSettled() {
    providerDone = true;
    if (resultDone) remove();
  }
  // Keep the entry until both the check and its underlying provider call settle.
  // An overdue provider still occupies its upstream slot.
  void pending.then(providerSettled, providerSettled);
  return {
    waiting: 0,
    ordinary: 0,
    invalidate: () => { invalidated = true; },
    result: result.then((account) => invalidated ? undefined : account)
      .finally(() => {
        resultDone = true;
        if (providerDone) remove();
      }),
  };
}

type PendingSessionCheck = {
  sessionId: string;
  check: ReturnType<typeof trackCheck>;
};

function boundedResolver(
  options: Options,
  timeout: number,
  maximum: number,
  now: () => number,
  monotonic: () => number,
) {
  let inFlight = 0;
  let newChecks = 0;
  const ordinaryLimit = maximum - Math.min(2, maximum - 1);
  const checks = new Map<string, PendingSessionCheck>();

  function startCheck(cookie: string, sessionId: string, renewal: boolean) {
    if (inFlight >= maximum || (!renewal && newChecks >= ordinaryLimit))
      throw new SessionUnavailable();
    const started = monotonic();
    if (!Number.isFinite(started)) throw new SessionUnavailable();
    inFlight++;
    if (!renewal) newChecks++;
    const pending = Promise.resolve()
      .then(() =>
        options.readSession({ origin: options.origin, cookie, renewal }),
      )
      .finally(() => {
        inFlight--;
        if (!renewal) newChecks--;
      });
    const check = trackCheck(
      pending,
      finishCheck(pending, started, timeout, now, monotonic),
      () => {
        if (checks.get(cookie)?.check === check) checks.delete(cookie);
      },
    );
    checks.set(cookie, { sessionId, check });
    return check;
  }

  return {
    async resolve(cookie: string, sessionId: string, renewal: boolean) {
      // Admission and renewal read the same provider session. Renewal has
      // priority for upstream slots and waiter slots, with the original deadline.
      const check = checks.get(cookie)?.check ?? startCheck(cookie, sessionId, renewal);
      if (check.waiting >= maximum || (!renewal && check.ordinary >= ordinaryLimit))
        throw new SessionUnavailable();
      check.waiting++;
      if (!renewal) check.ordinary++;
      return check.result;
    },
    signedOut(sessionId: string) {
      for (const [cookie, entry] of checks) {
        if (entry.sessionId !== sessionId) continue;
        entry.check.invalidate();
        checks.delete(cookie);
      }
    },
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
  const resolver = boundedResolver(options, timeout, maximum, now, monotonic);
  function sessionCookie(cookie: string) {
    if (cookie.length > 8192) return null;
    if (!cookie) return;
    return options.selectSessionCookie ? options.selectSessionCookie(cookie) : cookie;
  }
  return {
    sessionCookie,
    signedOut: resolver.signedOut,
    // The returned closure remains server-side; no cookie enters client auth fields.
    forSocket(origin: string | undefined, cookie: string | undefined) {
      if (origin !== options.origin || !cookie) return;
      const sessionId = sessionCookie(cookie);
      if (!sessionId) return;
      return (renewal = false) => resolver.resolve(cookie, sessionId, renewal);
    },
  };
}
