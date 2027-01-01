import { createHash } from "node:crypto";
import { z } from "zod";
import { SessionUnavailable } from "./identity.ts";
type Config = { origin: string; baseUrl: string; cookieSecret: string };
type Context = { origin: string; cookie: string; renewal?: boolean };
const silent = { warn() {}, error() {}, info() {}, debug() {} };
const routes = new Map([
  ["/api/auth/sign-in/email", "POST"],
  ["/api/auth/sign-out", "POST"],
]);
const deny = (status: number = 403) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } });

function configuration({ origin, baseUrl, cookieSecret }: Config) {
  const app = URL.parse(origin),
    auth = URL.parse(baseUrl);
  if (
    !app ||
    app.protocol !== "https:" ||
    app.origin !== origin ||
    app.username ||
    app.password ||
    !auth ||
    auth.protocol !== "https:" ||
    auth.username ||
    auth.password ||
    auth.port ||
    !/^[a-z0-9-]+\.neonauth\.[a-z0-9.-]+\.neon\.tech$/.test(auth.hostname) ||
    !auth.pathname.endsWith("/auth") ||
    auth.search ||
    auth.hash ||
    auth.href !== baseUrl ||
    typeof cookieSecret !== "string" ||
    cookieSecret.length < 32
  )
    throw new Error("Invalid auth configuration");
  return { origin, baseUrl, cookieSecret };
}

async function boundedBody(request: Request | Response, signal: AbortSignal) {
  if (Number(request.headers.get("content-length")) > 8192) {
    if (request.body) void request.body.cancel().catch(() => {});
    return;
  }
  if (!request.body) return;
  const reader = request.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  const aborted = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(new Error("Body deadline"));
    else
      signal.addEventListener(
        "abort",
        () => reject(new Error("Body deadline")),
        { once: true },
      );
  });
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) return Buffer.concat(chunks);
      size += value.byteLength;
      if (size > 8192) return;
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const jsonString = String.raw`("(?:\\.|[^"\\])*")`;
const jsonSpace = String.raw`[\t\n\r ]*`;
const loginBody = new RegExp(
  `^${jsonSpace}\\{${jsonSpace}${jsonString}${jsonSpace}:${jsonSpace}${jsonString}` +
    `${jsonSpace},${jsonSpace}${jsonString}${jsonSpace}:${jsonSpace}${jsonString}${jsonSpace}\\}${jsonSpace}$`,
);
const emailAddress = z.email();
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function loginEmail(body: Uint8Array) {
  try {
    const fields = loginBody.exec(utf8.decode(body));
    if (!fields) return;
    const [first, firstValue, second, secondValue] =
      fields.slice(1).map((field) => JSON.parse(field) as string);
    if (first === "email" && second === "password" && secondValue.length &&
        emailAddress.safeParse(firstValue).success) return firstValue;
    if (first === "password" && second === "email" && firstValue.length &&
        emailAddress.safeParse(secondValue).success) return secondValue;
  } catch {
    // Invalid UTF-8 or JSON string syntax.
  }
}

function loginWindow() {
  const attempts = new Map<string, { count: number; reset: number }>();
  return function admit(email: string, now = performance.now()) {
    const key = createHash("sha256").update(email.toLowerCase()).digest("hex");
    // Monotonic insertion times and equal window lengths keep expiry ordered.
    for (const [candidate, value] of attempts) {
      if (value.reset > now) break;
      attempts.delete(candidate);
    }
    let entry = attempts.get(key);
    if (!entry) {
      if (attempts.size >= 10_000) return false;
      entry = { count: 0, reset: now + 15 * 60_000 };
      attempts.set(key, entry);
    }
    if (entry.count >= 5) return false;
    entry.count++;
    return true;
  };
}

type Session = {
  user?: { id?: unknown };
  session?: { userId?: unknown; expiresAt?: unknown };
};
type Operations = {
  proxy: (config: {
    request: Request;
    path: string;
    baseUrl: string;
    cookieSecret: string;
    sameSite: "strict";
    log: typeof silent;
  }) => Promise<Response>;
  session: (context: Context, config: Config) => Promise<Session | undefined>;
};
function capacity(reserve = 0) {
  let pendingCount = 0;
  let ordinaryPending = 0;
  return async function admitted<T>(
    work: (signal: AbortSignal) => Promise<T>,
    fallback: T,
    renewal = false,
  ): Promise<T> {
    if (pendingCount >= 16 || (!renewal && ordinaryPending >= 16 - reserve)) return fallback;
    pendingCount++;
    if (!renewal) ordinaryPending++;
    const controller = new AbortController();
    const pending = Promise.resolve()
      .then(() => work(controller.signal))
      .finally(() => {
        pendingCount--;
        if (!renewal) ordinaryPending--;
      });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        pending,
        new Promise<T>((resolve) => {
          timer = setTimeout(() => {
            controller.abort();
            resolve(fallback);
          }, 3000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}

async function proxyRequest(
  request: Request,
  url: URL,
  method: string,
  options: Config,
  operations: Operations,
  signal: AbortSignal,
  admitLogin: ReturnType<typeof loginWindow>,
) {
  const { origin, baseUrl, cookieSecret } = options;
  try {
    const signIn = url.pathname === "/api/auth/sign-in/email";
    if (signIn && !request.body) return deny(400);
    const body = await boundedBody(request, signal);
    if (body === undefined) return deny(413);
    if (signIn) {
      const email = loginEmail(body);
      if (!email) return deny(400);
      if (!admitLogin(email))
        return new Response(null, {
          status: 429,
          headers: { "Cache-Control": "no-store", "Retry-After": "900" },
        });
    }
    const headers = new Headers({
      Origin: origin,
      "Content-Type": "application/json",
    });
    const cookie = request.headers.get("cookie");
    if (cookie) headers.set("Cookie", cookie);
    const clean = new Request(url, { method, headers, body });
    const result = await operations.proxy({
      request: clean,
      path: url.pathname.slice("/api/auth/".length),
      baseUrl,
      cookieSecret,
      sameSite: "strict",
      log: silent,
    });
    const responseBody = result.body
      ? await boundedBody(result, signal)
      : Buffer.alloc(0);
    if (responseBody === undefined) return deny(502);
    if (!result.ok)
      return deny(result.status === 401 || result.status === 403 ? 401 : 502);
    const cookies = result.headers.getSetCookie();
    if (cookies.length > 16 || cookies.some((cookie) => cookie.length > 4096))
      return deny(502);
    const output = new Headers({ "Cache-Control": "no-store" });
    for (const cookie of cookies) output.append("Set-Cookie", cookie);
    return new Response(null, { status: 204, headers: output });
  } catch {
    return deny(503);
  }
}

// Internal integration seam: production factory below never accepts operations.
export function authAdapterCore(options: Config, operations: Operations) {
  const { origin } = configuration(options);
  const admitProxy = capacity(),
    admitLogout = capacity(),
    admitSession = capacity(2);
  const admitLogin = loginWindow();
  async function readSession(context: Context) {
    if (
      context.origin !== origin ||
      typeof context.cookie !== "string" ||
      context.cookie.length > 8192
    )
      return;
    const unavailable = Symbol("unavailable");
    try {
      const result = await admitSession<Session | undefined | typeof unavailable>(
        () => operations.session(context, options),
        unavailable,
        context.renewal === true,
      );
      if (result === unavailable) throw new SessionUnavailable();
      return result;
    } catch {
      throw new SessionUnavailable();
    }
  }
  async function authHandler(request: Request) {
    const url = new URL(request.url),
      method = routes.get(url.pathname);
    if (
      !method ||
      request.method !== method ||
      url.origin !== origin ||
      url.search ||
      request.headers.get("origin") !== origin ||
      request.headers.has("authorization") ||
      (request.headers.get("cookie")?.length ?? 0) > 8192
    )
      return deny();
    if (request.headers.get("content-type") !== "application/json")
      return deny(415);
    const admit = url.pathname === "/api/auth/sign-out" ? admitLogout : admitProxy;
    return admit(
      (signal) =>
        proxyRequest(request, url, method, options, operations, signal, admitLogin),
      deny(503),
    );
  }
  return { origin, readSession, authHandler };
}
