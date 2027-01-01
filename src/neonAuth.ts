import { createAuthServer, handleAuthProxyRequest } from "@neon/auth/server";
import { authAdapterCore } from "./neonAuthCore.ts";
import { SessionUnavailable } from "./hostedAuthContext.ts";

type Config = { origin: string; baseUrl: string; cookieSecret: string };
const silent = { warn() {}, error() {}, info() {}, debug() {} };

export function neonAuthAdapter(options: Config) {
  return authAdapterCore(options, {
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
      return result.data ?? undefined;
    },
  });
}
