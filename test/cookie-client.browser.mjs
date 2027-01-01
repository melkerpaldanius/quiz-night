import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright";
import { Server } from "socket.io";

const engines = { chromium, firefox, webkit };
const engine = process.argv[2] ?? "chromium";
if (!Object.hasOwn(engines, engine)) throw Error("Unknown browser: " + engine);

function fixtureServer(js, state) {
  return createServer((req, res) => {
    if (req.url === "/app.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      res.end(js);
      return;
    }
    if (req.url === "/api/library") {
      state.requests.push({
        authorization: req.headers.authorization,
        cookie: req.headers.cookie,
      });
      res.writeHead(
        state.valid && req.headers.cookie === "session=synthetic" ? 200 : 403,
        { "Content-Type": "application/json" },
      );
      res.end(
        JSON.stringify(
          state.valid && req.headers.cookie === "session=synthetic"
            ? {
                quizzes: [],
                reports: [],
                warnings: [],
                tasks: [],
                addresses: [],
                port: 0,
                laptop: false,
              }
            : { error: "Access denied." },
        ),
      );
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(
      '<meta name="quiz-hosted" content="reference"><meta name="quiz-hosted-session" content="cookie"><div id="root"></div><script src="/app.js"></script>',
    );
  });
}

async function fixture(t) {
  const bundle = await build({
    entryPoints: ["src/app.tsx"],
    bundle: true,
    write: false,
    format: "iife",
    loader: { ".css": "empty" },
  });
  const js = bundle.outputFiles[0].text;
  const requests = [];
  const sockets = [];
  const state = { valid: true, requests };
  const http = fixtureServer(js, state);
  const io = new Server(http);
  io.on("connection", (socket) => {
    sockets.push({
      auth: socket.handshake.auth,
      cookie: socket.handshake.headers.cookie,
      libraries: requests.length,
    });
    socket.on("active", (_body, ack) => ack({}));
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  t.after(() => new Promise((resolve) => io.close(resolve)));
  const origin = `http://127.0.0.1:${http.address().port}`;
  const browser = await engines[engine].launch(
    process.env.QUIZ_BROWSER_PATH
      ? { executablePath: process.env.QUIZ_BROWSER_PATH }
      : {},
  );
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.addCookies([
    { name: "session", value: "synthetic", url: origin },
  ]);
  return {
    io,
    requests,
    sockets,
    origin,
    context,
    expire: () => {
      state.valid = false;
    },
    renew: () => {
      state.valid = true;
    },
  };
}

test("cookie owner is checked before host intent; PIN guest stays anonymous", async (t) => {
  const { io, requests, sockets, origin, context, expire, renew } =
    await fixture(t);
  const host = await context.newPage();
  const hostConnected = once(io, "connection");
  await host.goto(origin);
  await host
    .getByRole("button", { name: "Create quiz" })
    .waitFor();
  await host.waitForFunction(() =>
    document.querySelector('[aria-label="Refresh library"]'),
  );
  assert.equal(requests[0].authorization, undefined);
  await hostConnected;
  assert.deepEqual(sockets[0].auth, { intent: "host" });
  assert.equal(sockets[0].libraries, 1);
  const guest = await context.newPage();
  const connected = once(io, "connection");
  await guest.goto(origin + "/?pin=123456");
  await connected;
  assert.deepEqual(sockets[1].auth, { intent: "guest" });
  assert.equal(sockets[1].cookie, "session=synthetic");
  expire();
  const disconnected = once([...io.sockets.sockets.values()][0], "disconnect");
  await host.getByRole("button", { name: "Refresh library" }).click();
  await disconnected;
  const denied = await context.newPage();
  const before = sockets.length;
  await denied.goto(origin);
  await denied.getByText("Host sign-in is not available yet.").waitFor();
  assert.equal(sockets.length, before);
  renew();
  const revoked = await context.newPage();
  const admitted = once(io, "connection");
  await revoked.goto(origin);
  const [serverSocket] = await admitted;
  await revoked.getByRole("button", { name: "Create quiz" }).waitFor();
  serverSocket.disconnect(true);
  await revoked.getByText("Host sign-in is not available yet.").waitFor();
});
