import { SessionUnavailable } from "./hostedAuthContext.ts";
type HostedAction = (
  action: string,
  call: {
    id: string;
    body: Record<string, unknown>;
    origin?: string;
    credential?: string;
  },
) => Promise<{ status: number; body: unknown }>;

const maximumBytes = 9 * 1024 * 1024;

function json(body: unknown, status: number, allow?: string) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(allow && { Allow: allow }),
    },
  });
}

function error(status: number, message: string, allow?: string) {
  return json({ error: message }, status, allow);
}

async function readBody(request: Request) {
  if (!request.body || request.body.locked || request.bodyUsed)
    return { status: 400 } as const;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximumBytes) return { status: 413 } as const;
      text += decoder.decode(value, { stream: true });
    }
    const body: unknown = JSON.parse(text + decoder.decode());
    if (!body || typeof body !== "object" || Array.isArray(body))
      return { status: 400 } as const;
    return { status: 200, body: body as Record<string, unknown> } as const;
  } catch {
    // Invalid input and unreadable bodies get the same client error.
    return { status: 400 } as const;
  } finally {
    // Do not wait for the sender after rejecting an incomplete upload.
    void reader.cancel().catch(() => {
      // A transport failure may already have closed the stream.
    });
    reader.releaseLock();
  }
}

export function hostedHttpHandler(api: HostedAction) {
  return async (request: Request): Promise<Response> => {
    const action = /^\/api\/([A-Za-z][A-Za-z0-9]*)$/.exec(
      new URL(request.url).pathname,
    )?.[1];
    if (!action) return error(404, "Unknown route.");
    if (request.method !== "POST") return error(405, "POST required.", "POST");

    const authorization = request.headers.get("Authorization");
    const credential =
      authorization === null
        ? undefined
        : /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i.exec(authorization)?.[1];
    if (authorization !== null && credential === undefined)
      return error(403, "Access denied.");

    const contentType = request.headers
      .get("Content-Type")
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase();
    if (contentType !== "application/json") return error(415, "JSON required.");
    if (Number(request.headers.get("Content-Length")) > maximumBytes)
      return error(413, "Request body too large.");

    const input = await readBody(request);
    if (input.status === 413) return error(413, "Request body too large.");
    if (input.status === 400) return error(400, "JSON object required.");
    const { body } = input;
    try {
      const result = await api(action, {
        origin: request.headers.get("Origin") ?? undefined,
        credential,
        id: typeof body.id === "string" ? body.id : "",
        body,
      });
      return json(result.body, result.status);
    } catch (cause) {
      if (cause instanceof SessionUnavailable)
        return error(503, "Session temporarily unavailable.");
      // Storage and identity failures must not expose internal details.
      return error(500, "Request failed.");
    }
  };
}
