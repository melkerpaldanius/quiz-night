import express from "express";
import { Server } from "socket.io";
import { createServer } from "node:http";
import type { Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { randomUUID, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, realpathSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";

import { assignmentWriter } from "./submissions.ts";
import { LivePhotos } from "./photos.ts";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { Store, UnreadableSnapshot } from "./store.ts";
import { validate } from "./quiz.ts";
import { games, points, valid } from "./game.ts";
import { starters } from "./starter.ts";
import type { Quiz, Report } from "./types.ts";

function priority(name: string) {
  if (/^(wi[- ]?fi|wireless|wlan|wlp|en0$)/i.test(name)) return 0;
  if (/^(ethernet|eth[0-9]|en[0-9]|enp)/i.test(name)) return 1;
  return 2;
}

export function addresses(
  nets: Record<
    string,
    { family: string; address: string; internal?: boolean }[] | undefined
  > = networkInterfaces(),
) {
  return [
    ...new Set(
      Object.entries(nets)
        .sort(([a], [b]) => priority(a) - priority(b))
        .flatMap(
          ([, ips]) =>
            ips
              ?.filter(
                (i) =>
                  i.family === "IPv4" &&
                  !i.internal &&
                  !i.address.startsWith("169.254."),
              )
              .map((i) => i.address) ?? [],
        ),
    ),
  ];
}

const validOperationId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{32}$/.test(id);

const version = (q?: Quiz) =>
  q ? createHash("sha256").update(JSON.stringify(q)).digest("hex") : undefined;

export async function generate(
  topic: string,
  request: (url: string, opts: RequestInit) => Promise<Response> = fetch,
) {
  const base = "http://127.0.0.1:11434/api/";
  const tags = await (
    await request(base + "tags", {
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    })
  ).json();
  const model = tags.models.find(
    (m: { name: string; remote_host?: string; remote_model?: string }) =>
      !m.remote_host &&
      !m.remote_model &&
      !/cloud/i.test(m.name) &&
      (!process.env.QUIZ_MODEL || m.name === process.env.QUIZ_MODEL),
  )?.name;
  if (!model) throw Error();
  const response = await request(base + "generate", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(180000),
    body: JSON.stringify({
      model,
      stream: false,
      format: "json",
      prompt:
        "Create five trivia questions on this topic: " +
        topic +
        '. Return JSON {"questions":[{"prompt":"question text","options":["correct answer","wrong answer","wrong answer","wrong answer"]}]}. Always put the correct answer first. No line breaks in fields.',
    }),
  });
  if (!response.ok) throw Error("Local model unavailable");
  const line = z
    .string()
    .trim()
    .min(1)
    .regex(/^[^*\r\n][^\r\n]*$/);
  const generated = z
    .object({
      questions: z
        .array(
          z.object({
            prompt: line.max(300),
            options: z
              .array(line.max(120))
              .min(2)
              .max(4)
              .refine(
                (choices) =>
                  new Set(choices.map((text) => text.toLowerCase())).size ===
                  choices.length,
              ),
          }),
        )
        .min(1)
        .max(100),
    })
    .parse(JSON.parse((await response.json()).response));
  return generated.questions
    .map(
      (
        { prompt, options }: { prompt: string; options: string[] },
        i: number,
      ) => {
        const choices = options.slice(1);
        choices.splice(i % options.length, 0, "* " + options[0]);
        return [prompt, ...choices].join("\n");
      },
    )
    .join("\n\n");
}
export function storageId(dir: string) {
  return createHash("sha256").update(realpathSync(dir)).digest("hex");
}

export async function launch(dir: string, port: number) {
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
  const submit = assignmentWriter(db, save);
  const photos = new LivePhotos();
  const secret = randomUUID() as string;
  const hosts = new Set([secret]);
  let pairing = { key: "", until: 0 };
  const app = express();
  app.use((req, res, next) => {
    res.set({
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws:; frame-ancestors 'none'",
    });
    if (
      req.headers.origin &&
      req.headers.origin !== "http://" + req.headers.host
    )
      return res.sendStatus(403);
    next();
  });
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
      turn.then(() => {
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
  const json = (res: express.Response, body: unknown) =>
    send(res.type("json"), Buffer.from(JSON.stringify(body)));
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
  const dataId = storageId(dir);
  app.get("/api/check", (req, res) => {
    if (req.socket.remoteAddress === "127.0.0.1")
      res.set("X-Quiz-Storage", dataId);
    res
      .set("X-Quiz-Night", "running")
      .send("Connected to Quiz Night. You can close this tab.");
  });
  app.post("/api/:action", express.json({ limit: "9mb" }), async (req, res) => {
    const fail = (error: string, status = 400) =>
      res.status(status).json({ error });
    if (!req.is("application/json") || !req.body) return fail("JSON required");
    const body = req.body;
    const { action } = req.params;
    const id = typeof body.id === "string" ? body.id : "";
    const token = req.headers.authorization?.slice(7) ?? "";
    const laptop =
      req.socket.remoteAddress === "127.0.0.1" &&
      req.headers.host === "127.0.0.1:" + port;
    if (action === "bootstrap")
      return res.json({ token: laptop ? secret : "" });
    if (action === "redeem") {
      if (
        !pairing.key ||
        body.key !== pairing.key ||
        Date.now() > pairing.until
      )
        return fail("Pairing link expired or already used.", 403);
      pairing.key = "";
      const token = randomUUID();
      hosts.add(token);
      return res.json({ token });
    }
    if (action === "task" || action === "submit") {
      const row = db.prepare("SELECT body FROM tasks WHERE id=?").get(id);
      if (!row) return fail("Assignment closed.", 404);
      const quiz = store.decode<Quiz>(String(row.body));
      if (action === "task")
        return json(res, {
          ...quiz,
          questions: quiz.questions.map((q) => ({ ...q, correct: [] })),
        });
      const name =
        typeof body.name === "string" ? body.name.trim().slice(0, 30) : "";
      const { answers, attemptId } = body;
      if (attemptId !== undefined && !validOperationId(attemptId))
        return fail("Invalid assignment attempt ID.");
      if (
        !name ||
        !Array.isArray(answers) ||
        answers.length !== quiz.questions.length ||
        quiz.questions.some((q, i) => !valid(q, answers[i]))
      )
        return fail("Check your name and answers.");
      let score = 0;
      const rounds = quiz.questions.map((question, i) => {
        const answer = answers[i],
          earned = points(question, answer, 1);
        score += earned;
        return {
          question,
          participants: 1,
          results: [{ name, answer, points: earned }],
        };
      });
      const recordedScore = submit(id, attemptId, {
        title: "Assignment · " + quiz.title,
        date: new Date().toISOString(),
        ranks: [{ name, score }],
        rounds,
      });
      if (recordedScore === null)
        return fail(
          "This attempt was already submitted with different details.",
          409,
        );
      return res.json({ score: recordedScore });
    }
    if (!hosts.has(token)) return fail("Pair this device again.", 403);
    switch (action) {
      case "pair":
        if (!laptop || token !== secret)
          return fail("Pair from the laptop.", 403);
        pairing = { key: randomUUID(), until: Date.now() + 120000 };
        return res.json({ key: pairing.key });
      case "network":
        return res.json({ addresses: addresses(), port });
      case "report": {
        const row = db
          .prepare("SELECT body FROM reports WHERE rowid=?")
          .get(id);
        if (!row) return fail("Report unavailable.", 404);
        return json(res, store.decode<Report>(String(row.body)));
      }
      case "library": {
        const warnings: string[] = [];
        const quizzes = store.list(warnings);
        return json(res, {
          quizzes,
          warnings,
          versions: Object.fromEntries(quizzes.map((q) => [q.id, version(q)])),
          addresses: addresses(),
          port,
          laptop,
          reports: db
            .prepare(
              "SELECT CAST(rowid AS TEXT) AS id, json_extract(body,'$.title') AS title, json_extract(body,'$.date') AS date, json_extract(body,'$.ranks') AS ranks FROM reports ORDER BY rowid DESC",
            )
            .all()
            .map((r) => ({ ...r, ranks: JSON.parse(String(r.ranks)) })),
          tasks: db
            .prepare(
              "SELECT id,json_extract(body,'$.title') AS title FROM tasks",
            )
            .all(),
        });
      }
      case "save":
      case "delete": {
        try {
          const q = action === "save" ? validate(body.quiz) : undefined;
          const creationId = body.creationId;
          if (
            creationId !== undefined &&
            (!validOperationId(creationId) ||
              !q ||
              q.id ||
              body.version !== undefined)
          )
            return fail("Invalid quiz creation ID");
          const key = creationId ?? (q?.id || id || randomUUID());
          if (!/^[a-zA-Z0-9-]{1,100}$/.test(key))
            return fail("Invalid quiz identifier");
          const current = version(store.get(key));
          // Return a lost acknowledgement only for an identical creation.
          // An edited copy must still trigger the usual version conflict.
          if (
            creationId &&
            current &&
            q &&
            current === version({ ...q, id: key })
          )
            return res.json({ id: key, version: current });
          if (current !== body.version)
            return fail(
              "Quiz changed on another device. Use Copy quiz to keep this draft, then reload and paste it into a new quiz.",
              409,
            );
          if (q) {
            const saved = { ...q, id: key };
            store.save(saved);
            return res.json({ id: key, version: version(saved) });
          }
          store.delete(key);
          return res.json({ id: key });
        } catch (e) {
          if (e instanceof UnreadableSnapshot) throw e;
          if (e instanceof Error && "code" in e) throw e;
          return fail(String(e));
        }
      }
      case "assign": {
        const q = store.get(id);
        if (!q) return fail("Quiz missing");
        if (q.questions.some((q) => q.type === "anonymous"))
          return fail(
            "Anonymous polls are live only. Remove them before assigning.",
          );
        const key = randomUUID();
        db.prepare("INSERT INTO tasks VALUES (?,?)").run(key, store.encode(q));
        return res.json({ id: key });
      }
      case "stop":
        db.prepare("DELETE FROM tasks WHERE id=?").run(id);
        return res.json({});
      case "generate":
        try {
          return res.json({
            text: await generate(String(body.topic).slice(0, 500)),
          });
        } catch {
          return fail(
            "Could not generate. Run Ollama with a local model and try again.",
          );
        }
      default:
        return fail("Unknown action", 404);
    }
  });
  app.use(((err, _req, res, _next) => {
    if (err instanceof UnreadableSnapshot)
      return res.status(422).json({ error: err.message });
    if (err.status === 413)
      return res
        .status(413)
        .json({ error: "Quiz too large. Use fewer photos." });
    if (err.status === 400)
      return res.status(400).json({ error: "Invalid JSON." });
    res.status(500).json({
      error:
        "Unable to complete the request. Check available disk space and try again.",
    });
  }) as express.ErrorRequestHandler);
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
      done(
        null,
        !req.headers.origin ||
          req.headers.origin === "http://" + req.headers.host,
      ),
  });
  io.use((s, next) => {
    s.data.host = hosts.has(s.handshake.auth.token);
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
  games(io, (id) => store.get(id), save, photos);
  try {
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
    },
  };
}
