import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { Readable } from "node:stream";
import { Server } from "socket.io";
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
    new URL(incoming.url?.startsWith("/") && !incoming.url.startsWith("//") ? incoming.url : "/", "http://localhost"),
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

// Reference composition: the caller supplies trusted identity and owner-bound adapters.
export function hostedNode(
  options: Parameters<typeof createHostedApi>[0] & {
    owner: AccountId;
    bindRoom: Parameters<typeof hostedRoom>[2];
  },
) {
  const handle = hostedHttpHandler(createHostedApi(options));
  const http = createServer((incoming, outgoing) => {
    void forwardHostedRequest(incoming, outgoing, handle);
  });
  const socketServer = new Server(http);
  useHostedSocketAdmission(socketServer, options.identity);
  hostedRoom(socketServer, options.owner, options.bindRoom);
  return { http, socketServer };
}
