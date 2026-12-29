import express from "express";
import { Server } from "socket.io";
import { createServer } from "node:http";
import type { Socket } from "node:net";
import { randomUUID, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, realpathSync } from "node:fs";
import { gzipSync } from "node:zlib";
import {
  setImmediate as nextTurn,
  setTimeout as delay,
} from "node:timers/promises";
import { join } from "node:path";

import { createApi } from "./api.ts";
import { composeIdentity, type LocalIdentity } from "./identity.ts";
import { LivePhotos } from "./photos.ts";
import { fileURLToPath } from "node:url";
import { Store, UnreadableSnapshot, asyncQuizStorage } from "./store.ts";
import { games } from "./game.ts";
import { localReportWriter } from "./liveReportStorage.ts";
import { localSessions } from "./submissions.ts";
import { starters } from "./starter.ts";
import type { Report } from "./types.ts";

export { addresses } from "./network.ts";
export { generate } from "./generate.ts";

export function storageId(dir: string) {
  return createHash("sha256").update(realpathSync(dir)).digest("hex");
}

function openStorage(dir: string) {
  const store = new Store(dir);
  const db = new DatabaseSync(dir + "/sessions.sqlite");
  db.exec(
    "CREATE TABLE IF NOT EXISTS reports(body TEXT); CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, body TEXT)",
  );
  if (!db.prepare("PRAGMA user_version").get()?.user_version) {
    for (const quiz of [...starters].reverse())
      if (!store.get(quiz.id)) store.save(quiz);
    db.exec("PRAGMA user_version=1");
  }
  const save = (r: Report) => {
    db.prepare("INSERT INTO reports(body) VALUES (?)").run(store.encode(r));
  };
  return { db, store, save };
}

function createApp(identity: LocalIdentity) {
  const app = express();
  app.use((req, res, next) => {
    res.set({
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data:; media-src data:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws:; frame-ancestors 'none'",
    });
    if (!identity.allowsOrigin(req.headers.origin, req.headers.host))
      return res.sendStatus(403);
    next();
  });
  return app;
}

function createSender() {
  // Large simultaneous writes stalled on the Mac LAN interface. Share turns
  // across clients, with at most one pending chunk per response.
  let turn = Promise.resolve();
  function send(res: express.Response, bytes: Buffer) {
    if (
      process.platform !== "darwin" ||
      res.req.socket.remoteAddress === "127.0.0.1"
    )
      return res.send(bytes);
    const size = 16 * 1024;
    res.set("Content-Length", String(bytes.length));
    if (res.req.method === "HEAD") return res.end();
    let offset = 0;
    function schedule() {
      turn = turn.then(() => delay(2));
      void turn.then(() => {
        if (res.destroyed || res.writableEnded) return;
        const chunk = bytes.subarray(offset, offset + size);
        offset += chunk.length;
        if (offset === bytes.length) res.end(chunk);
        else if (res.write(chunk)) schedule();
        else res.once("drain", schedule);
      });
    }
    schedule();
    return res;
  }
  return send;
}

type Send = ReturnType<typeof createSender>;

function serveAssets(app: express.Express, send: Send, photos: LivePhotos) {
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  // Phones can reuse a single HTTP connection instead of opening one each for
  // script and stylesheet at the same time as the rest of the room.
  const css = readFileSync(join(dist, "app.css"), "utf8");
  const html = readFileSync(join(dist, "index.html"), "utf8").replace(
    /<link rel="stylesheet" href="\/app\.css"\s*\/?>/,
    () => "<style>" + css + "</style>",
  );
  for (const [path, mime, content] of [
    [["/", "/index.html"], "html", Buffer.from(html)],
    ["/app.js", "js", readFileSync(join(dist, "app.js"))],
    ["/qr.js", "js", readFileSync(join(dist, "qr.js"))],
    ["/quiz-file.js", "js", readFileSync(join(dist, "quiz-file.js"))],
    ["/app.css", "css", Buffer.from(css)],
  ] satisfies [string | string[], string, Buffer][]) {
    const compressed = gzipSync(content);
    const tag =
      'W/"' + createHash("sha256").update(content).digest("hex") + '"';
    app.get(path, (req, res) => {
      res
        .vary("Accept-Encoding")
        .type(mime)
        .set({ ETag: tag, "Cache-Control": "private, no-cache" });
      if (req.headers["if-none-match"] === tag) return res.status(304).end();
      if (req.acceptsEncodings("gzip"))
        return send(res.set("Content-Encoding", "gzip"), compressed);
      return send(res, content);
    });
  }
  app.get("/photos/:key", (req, res) => {
    const photo = photos.get(req.params.key);
    if (!photo) return res.sendStatus(404);
    send(
      res
        .set("Cache-Control", "private, max-age=3600, immutable")
        .type(photo.type),
      photo.bytes,
    );
  });
}

function serveApi(
  app: express.Express,
  send: Send,
  dir: string,
  options: Parameters<typeof createApi>[0],
) {
  const json = (res: express.Response, body: unknown) =>
    send(res.type("json"), Buffer.from(JSON.stringify(body)));
  const dataId = storageId(dir);
  app.get("/api/check", (req, res) => {
    if (req.socket.remoteAddress === "127.0.0.1")
      res.set("X-Quiz-Storage", dataId);
    res
      .set("X-Quiz-Night", "running")
      .send("Connected to Quiz Night. You can close this tab.");
  });
  const api = createApi(options);
  app.post("/api/:action", express.json({ limit: "9mb" }), async (req, res) => {
    if (!req.is("application/json") || !req.body)
      return res.status(400).json({ error: "JSON required" });
    const { status, body, large } = await api(req.params.action, {
      body: req.body,
      id: typeof req.body.id === "string" ? req.body.id : "",
      token: /^Bearer (.+)$/i.exec(req.headers.authorization ?? "")?.[1] ?? "",
      laptop:
        req.socket.remoteAddress === "127.0.0.1" &&
        req.headers.host === "127.0.0.1:" + options.port(),
    });
    if (large) return json(res, body);
    return res.status(status).json(body);
  });
  app.use(((err, _req, res, _next) => {
    if (err instanceof UnreadableSnapshot)
      return res.status(422).json({ error: err.message });
    if (err.status === 413)
      return res
        .status(413)
        .json({ error: "Quiz too large. Use fewer photos or sound clips." });
    if (err.status === 400)
      return res.status(400).json({ error: "Invalid JSON." });
    res.status(500).json({
      error:
        "Unable to complete the request. Check available disk space and try again.",
    });
  }) as express.ErrorRequestHandler);
}

function createConnections(app: express.Express, identity: LocalIdentity) {
  const server = createServer(app);
  // Let devices reuse their page connection when the first photo round starts.
  server.keepAliveTimeout = 90_000;
  const clients = new Set<Socket>();
  server.on("connection", (socket) => {
    clients.add(socket);
    socket.once("close", () => clients.delete(socket));
  });
  const io = new Server(server, {
    serveClient: false,
    // A full room receives a copy of the rankings at each reveal.
    perMessageDeflate: {
      threshold: 1024,
      serverNoContextTakeover: true,
      clientNoContextTakeover: true,
    },
    pingInterval: 5000,
    pingTimeout: 6000,
    allowRequest: (req, done) =>
      done(null, identity.allowsOrigin(req.headers.origin, req.headers.host)),
  });
  io.use((s, next) => {
    s.data.principal = identity.identify(s.handshake.auth.token);
    next();
  });
  // A direct WebSocket client that has left the only namespace needs no more data.
  io.on("connection", (socket) => {
    socket.once("disconnect", (reason) => {
      const tcp = socket.request.socket;
      if (
        reason === "client namespace disconnect" &&
        socket.request.headers.upgrade?.toLowerCase() === "websocket" &&
        !tcp.destroyed
      )
        tcp.resetAndDestroy();
    });
  });
  return { server, io, clients };
}

export { launchLocal as launch };

// Releases compose only local identity with the local store and room.
// Tests pass their own clock for what depends on the date.
export async function launchLocal(dir: string, port: number, now = Date.now) {
  const { db, store, save } = openStorage(dir);
  const quizStorage = asyncQuizStorage(store);
  const photos = new LivePhotos();
  const secret = randomUUID() as string;
  const hosts = new Set([secret]);
  const identity = composeIdentity({ profile: "local", hosts });
  const app = createApp(identity);
  const send = createSender();
  serveAssets(app, send, photos);
  const sessions = localSessions(db, store, save);
  serveApi(app, send, dir, {
    hostSessions: sessions,
    guestSessions: sessions,
    store: quizStorage,
    hosts,
    identity,
    secret,
    port: () => port,
    now,
  });
  const { server, io, clients } = createConnections(app, identity);
  try {
    games(io, (id) => quizStorage.get(id), localReportWriter(db, store), photos);
    await new Promise<void>((resolve, reject) =>
      server.once("error", reject).listen(port, "0.0.0.0", () => {
        server.off("error", reject);
        resolve();
      }),
    );
  } catch (error) {
    store.close();
    db.close();
    throw error;
  }
  port = (server.address() as { port: number }).port;
  return {
    secret,
    url: "http://127.0.0.1:" + port,
    async close() {
      const closing = io.close();
      for (const socket of clients)
        if (!socket.destroyed) socket.resetAndDestroy();
      await closing;
      store.close();
      db.close();
      // A client in this process, such as a test, reads that its connection is
      // gone in the first turn and lets go of it in the second. Without them, it
      // could use the old connection for the next server on the same port.
      await nextTurn();
      await nextTurn();
    },
  };
}
