import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { Readable } from "node:stream";
import { Server } from "socket.io";
import { bundledAssets } from "./bundledAssets.ts";
import { createHostedApi } from "./api.ts";
import { hostedHttpHandler } from "./hostedHttp.ts";
import { hostedCookieHttp } from "./hostedCookieHttp.ts";
import {
  canonicalHostedUrl,
  hostedSessionContexts,
} from "./hostedAuthContext.ts";
import { hostedRoom, useHostedSocketAdmission } from "./hostedRoom.ts";
import { hostedRoomRouter } from "./hostedRoomRouter.ts";
import type { AccountId } from "./identity.ts";

function webRequest(
  incoming: IncomingMessage,
  origin: string,
  cookieMode: boolean,
) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers))
    if (value !== undefined)
      headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  const method = incoming.method ?? "GET";
  const body =
    method === "GET" || method === "HEAD"
      ? undefined
      : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>);
  return new Request(
    cookieMode
      ? canonicalHostedUrl(origin, incoming.url ?? "")
      : new URL(
          incoming.url?.startsWith("/") && !incoming.url.startsWith("//")
            ? incoming.url
            : "/",
          origin,
        ),
    {
      method,
      headers,
      ...(body && { body, duplex: "half" as const }),
    },
  );
}

async function forwardHostedRequest(
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  handle: (request: Request) => Promise<Response>,
  origin: string,
  cookieMode: boolean,
) {
  try {
    const response = await handle(webRequest(incoming, origin, cookieMode));
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of response.headers)
      if (name !== "set-cookie") headers[name] = value;
    const cookies = response.headers.getSetCookie();
    if (cookies.length) headers["set-cookie"] = cookies;
    outgoing.writeHead(response.status, headers);
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    outgoing.destroy(
      error instanceof Error ? error : new Error("HTTP bridge failed"),
    );
  }
}

async function signOut(
  request: Request,
  handler: (request: Request) => Promise<Response>,
  contexts: ReturnType<typeof hostedSessionContexts>,
) {
  const sessionId = contexts.sessionCookie(request.headers.get("cookie") ?? "");
  if (sessionId === null)
    return new Response(null, {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  const response = await handler(request);
  if (response.ok && sessionId) contexts.signedOut(sessionId);
  return response;
}

function authRoute(
  handler: (request: Request) => Promise<Response>,
  origin: string,
  contexts?: ReturnType<typeof hostedSessionContexts>,
) {
  return async (request: Request) => {
    const url = new URL(request.url);
    const routes = new Map([
      ["/api/auth/sign-in/email", "POST"],
      ["/api/auth/get-session", "GET"],
      ["/api/auth/sign-out", "POST"],
    ]);
    const method = routes.get(url.pathname);
    const source = request.headers.get("origin");
    const validSource =
      method === "GET"
        ? request.headers.get("sec-fetch-site") === "same-origin" &&
          (source === null || source === origin)
        : source === origin;
    if (
      !method ||
      request.method !== method ||
      url.origin !== origin ||
      url.search ||
      !validSource ||
      request.headers.has("authorization")
    )
      return new Response(null, {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      });
    if (contexts && url.pathname === "/api/auth/sign-out")
      return signOut(request, handler, contexts);
    return handler(request);
  };
}

type Asset = ReturnType<typeof bundledAssets>[number];

function acceptsGzip(header: string | undefined) {
  const entries = (header ?? "").split(",").map((item) => item.trim());
  const gzip = entries.filter((item) => /^gzip(?:\s*;|$)/i.test(item));
  if (gzip.length !== 1) return false;
  const match = /^gzip(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(
    gzip[0],
  );
  return !!match && (match[1] === undefined || Number(match[1]) > 0);
}

function serveAsset(
  request: IncomingMessage,
  response: ServerResponse,
  assets: Asset[],
  enrollmentOrigin?: string,
) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const path = request.url?.split("?", 1)[0];
  const asset = assets.find((item) =>
    Array.isArray(item.path)
      ? item.path.includes(path ?? "")
      : item.path === path,
  );
  if (!asset) return false;
  const types: Record<string, string> = {
    html: "text/html; charset=utf-8",
    js: "text/javascript; charset=utf-8",
    css: "text/css; charset=utf-8",
  };
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader(
    "Content-Security-Policy",
    `default-src 'self'; img-src 'self' data:; media-src data:; style-src 'self' 'unsafe-inline'; connect-src 'self'${enrollmentOrigin ? ` ${enrollmentOrigin}` : ""}; frame-ancestors 'none'`,
  );
  response.setHeader("Content-Type", types[asset.mime]);
  response.setHeader("Cache-Control", "private, no-cache");
  response.setHeader("ETag", asset.tag);
  response.setHeader("Vary", "Accept-Encoding");
  if (request.headers["if-none-match"] === asset.tag) {
    response.writeHead(304).end();
    return true;
  }
  const gzip = acceptsGzip(request.headers["accept-encoding"]);
  if (gzip) response.setHeader("Content-Encoding", "gzip");
  response.end(
    request.method === "HEAD"
      ? undefined
      : gzip
        ? asset.compressed
        : asset.content,
  );
  return true;
}

// Reference composition: the caller supplies trusted identity and owner-bound adapters.
function enrollmentOrigin(enrollment?: string) {
  if (!enrollment) return;
  if (!/^https:\/\/[a-z0-9-]+\.neonauth\.[a-z0-9.-]+\.neon\.tech\/[a-zA-Z0-9_/-]+\/auth$/.test(enrollment))
    throw Error("Invalid enrollment URL");
  return new URL(enrollment).origin;
}

type HostedNodeOptions = Parameters<typeof createHostedApi>[0] & {
    owner: AccountId;
    processHealth?: boolean;
    multiRoom?: boolean;
    maxOwnerRooms?: number;
    guestAdmissionLimits?: Parameters<typeof hostedRoomRouter>[3];
    guestAdmissionWaitMs?: number;
    bindRoom: Parameters<typeof hostedRoom>[2];
    cookieHttp?: Omit<
      Parameters<typeof hostedCookieHttp>[0],
      "origins" | "createApi" | "contexts"
    > & {
      origin: string;
      authHandler?: (request: Request) => Promise<Response>;
      enrollmentBaseUrl?: string;
      recoveryBaseUrl?: string;
    };
  };

export function hostedNode(options: HostedNodeOptions) {
  const cookie = options.cookieHttp;
  const enrollment = cookie?.enrollmentBaseUrl;
  const recovery = cookie?.recoveryBaseUrl;
  const providerOrigin = enrollmentOrigin(enrollment);
  const recoveryOrigin = enrollmentOrigin(recovery);
  if (providerOrigin && recoveryOrigin && providerOrigin !== recoveryOrigin)
    throw Error("Conflicting auth origins");
  const assets = bundledAssets(cookie ? "hosted-cookie" : "hosted", enrollment, recovery);
  const origin = cookie?.origin ?? "http://localhost";
  const contexts = cookie && hostedSessionContexts(cookie);
  const handle = cookie
    ? hostedCookieHttp({
        ...cookie,
        origins: [cookie.origin],
        contexts,
        createApi: (identity) => createHostedApi({ ...options, identity }),
      })
    : hostedHttpHandler(createHostedApi(options));
  const http = createServer((incoming, outgoing) => {
    if (serveHealth(incoming, outgoing, options.processHealth)) return;
    if (serveAsset(incoming, outgoing, assets, providerOrigin ?? recoveryOrigin)) return;
    const authHandler = cookie?.authHandler;
    if (authHandler && incoming.url?.startsWith("/api/auth/")) {
      void forwardHostedRequest(
        incoming,
        outgoing,
        authRoute(authHandler, origin, contexts),
        origin,
        true,
      );
      return;
    }
    void forwardHostedRequest(incoming, outgoing, handle, origin, !!cookie);
  });
  const socketServer = new Server(http);
  admitSockets(socketServer, options.identity, contexts, cookie?.origin);
  if (options.multiRoom)
    hostedRoomRouter(
      socketServer,
      options.bindRoom,
      options.maxOwnerRooms,
      options.guestAdmissionLimits,
      options.guestAdmissionWaitMs,
    );
  else hostedRoom(socketServer, options.owner, options.bindRoom);
  return { http, socketServer };
}

function admitSockets(
  socketServer: Server,
  identity: Parameters<typeof useHostedSocketAdmission>[1],
  contexts: ReturnType<typeof hostedSessionContexts> | undefined,
  origin: string | undefined,
) {
  useHostedSocketAdmission(
    socketServer,
    identity,
    contexts
      ? {
          pollingOrigin: origin,
          checkForSocket(socket, origin) {
            if (
              socket.handshake.auth.intent !== "host" ||
              socket.handshake.auth.token !== undefined
            )
              return;
            return contexts.forSocket(origin, socket.handshake.headers.cookie);
          },
        }
      : undefined,
  );
}

function serveHealth(
  request: IncomingMessage,
  response: ServerResponse,
  enabled?: boolean,
) {
  if (!enabled || request.url !== "/healthz" || request.method !== "GET")
    return false;
  response.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
  });
  response.end('{"process":"ready"}');
  return true;
}
