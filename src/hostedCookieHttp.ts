import { hostedHttpHandler } from "./hostedHttp.ts";
import type { HostedIdentity } from "./identity.ts";
import {
  hostedSessionContexts,
  type SessionCookieSelector,
} from "./hostedAuthContext.ts";

type SessionData = {
  user?: { id?: unknown };
  session?: { userId?: unknown; expiresAt?: unknown };
};
type Options = {
  origins: readonly string[];
  selectSessionCookie?: SessionCookieSelector;
  readSession: (context: {
    origin: string;
    cookie: string;
  }) => Promise<SessionData | undefined>;
  createApi: (
    identity: HostedIdentity,
  ) => Parameters<typeof hostedHttpHandler>[0];
  contexts?: ReturnType<typeof hostedSessionContexts>;
  now?: () => number;
  monotonic?: () => number;
  timeoutMs?: number;
};

function trustedOrigins(origins: readonly string[]) {
  if (
    !origins.length ||
    origins.some((origin) => {
      const url = URL.parse(origin);
      return !url || url.protocol !== "https:" || url.origin !== origin;
    })
  )
    throw new Error("Explicit HTTPS origins required");
  return new Set(origins);
}

function identityForRequest(
  origin: string,
  cookie: string,
  allowed: Set<string>,
  contexts: ReturnType<typeof hostedSessionContexts>,
): HostedIdentity {
  return {
    profile: "hosted",
    allowsOrigin: (candidate) => !!candidate && allowed.has(candidate),
    async identifyHost(request) {
      if (request.origin !== origin || request.credential !== undefined) return;
      return contexts.forSocket(origin, cookie)?.();
    },
    async authorize() {
      return undefined;
    },
  };
}

export function hostedCookieHttp(options: Options) {
  const allowed = trustedOrigins(options.origins);
  if (options.contexts && allowed.size !== 1)
    throw new Error("Shared contexts require one origin");
  const contexts = new Map(
    [...allowed].map((origin) => [
      origin,
      options.contexts ?? hostedSessionContexts({ ...options, origin }),
    ]),
  );
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get("origin");
    // Cookie credentials are accepted only for explicitly trusted browser origins.
    if (
      !origin ||
      !allowed.has(origin) ||
      new URL(request.url).origin !== origin ||
      request.headers.has("authorization")
    )
      return Response.json(
        { error: "Access denied." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    const cookie = request.headers.get("cookie") ?? "";
    try {
      const identity = identityForRequest(
        origin,
        cookie,
        allowed,
        contexts.get(origin)!,
      );
      return await hostedHttpHandler(options.createApi(identity))(request);
    } catch {
      // Do not expose session or storage errors to callers.
      return Response.json(
        { error: "Request failed." },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }
  };
}
