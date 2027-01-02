import {
  createAuthServer,
  extractNeonAuthCookies,
  handleAuthProxyRequest,
  NEON_AUTH_COOKIE_PREFIX,
  NEON_AUTH_SESSION_COOKIE_NAME,
  parseCookieValue,
} from "@neon/auth/server";
import { authAdapterCore } from "./neonAuthCore.ts";
import { SessionUnavailable } from "./identity.ts";

type Config = { origin: string; baseUrl: string; cookieSecret: string };
const silent = { warn() {}, error() {}, info() {}, debug() {} };

function selectSessionCookie(cookie: string) {
  const name = NEON_AUTH_SESSION_COOKIE_NAME;
  let found = false;
  for (const pair of cookie.split(";")) {
    const key = pair.split("=", 1)[0].trim();
    if (key === name) {
      if (found) return null;
      found = true;
    }
    // The SDK's sign-out proxy reserializes decoded provider cookies.
    // A separator in a decoded value would change the forwarded cookie pairs.
    if (key.startsWith(NEON_AUTH_COOKIE_PREFIX) &&
        /[;\x00-\x1f\x7f]/.test(extractNeonAuthCookies(pair))) return null;
  }
  if (!found) return;
  const value = parseCookieValue(cookie, name);
  // The sign-out proxy parses and reserializes cookies before forwarding.
  // Permit only the token and signature alphabet, stable across both parsers.
  if (!value || !/^[a-zA-Z0-9._~+/=-]+$/.test(value)) return null;
  return value;
}

export function neonAuthAdapter(options: Config) {
  const adapter = authAdapterCore(options, {
    proxy: handleAuthProxyRequest,
    async session(context, config) {
      const auth = createAuthServer({
        baseUrl: config.baseUrl,
        cookieSecret: config.cookieSecret,
        sameSite: "strict",
        log: silent,
        context: () => ({
          getCookies: () => context.cookie,
          setCookie() {},
          getHeader: () => null,
          getOrigin: () => config.origin,
          getFramework: () => "node",
        }),
      });
      const result = await auth.getSession({
        query: { disableCookieCache: "true" },
      });
      if (result.error?.status === 401 || result.error?.status === 403) return;
      if (result.error) throw new SessionUnavailable();
      if (result.data?.user?.emailVerified !== true) return;
      return result.data ?? undefined;
    },
  });
  return { ...adapter, selectSessionCookie };
}
