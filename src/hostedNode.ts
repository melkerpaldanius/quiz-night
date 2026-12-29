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
import { hostedRoom, useHostedSocketAdmission } from "./hostedRoom.ts";
import type { AccountId } from "./identity.ts";

function webRequest(incoming: IncomingMessage) {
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
    new URL(
      incoming.url?.startsWith("/") && !incoming.url.startsWith("//")
        ? incoming.url
        : "/",
      "http://localhost",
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
  handle: ReturnType<typeof hostedHttpHandler>,
) {
  try {
    const response = await handle(webRequest(incoming));
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    outgoing.destroy(
      error instanceof Error ? error : new Error("HTTP bridge failed"),
    );
  }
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
    "default-src 'self'; img-src 'self' data:; media-src data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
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
export function hostedNode(
  options: Parameters<typeof createHostedApi>[0] & {
    owner: AccountId;
    bindRoom: Parameters<typeof hostedRoom>[2];
  },
) {
  const assets = bundledAssets("hosted");
  const handle = hostedHttpHandler(createHostedApi(options));
  const http = createServer((incoming, outgoing) => {
    if (serveAsset(incoming, outgoing, assets)) return;
    void forwardHostedRequest(incoming, outgoing, handle);
  });
  const socketServer = new Server(http);
  useHostedSocketAdmission(socketServer, options.identity);
  hostedRoom(socketServer, options.owner, options.bindRoom);
  return { http, socketServer };
}
