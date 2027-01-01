import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { hostedRoomRouter } from "../src/hostedRoomRouter.ts";
import { draft } from "./evening.ts";

const engines = { chromium, firefox, webkit };
const engine = process.argv[2] ?? "chromium";
if (!Object.hasOwn(engines, engine)) throw Error("Unknown browser: " + engine);

function libraryResponse(req, res, state) {
  state.requests.push({
    authorization: req.headers.authorization,
    cookie: req.headers.cookie,
  });
  if (state.unavailable) {
    res.writeHead(503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Session temporarily unavailable." }));
    return;
  }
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

function fixtureServer(js, css, state) {
  return createServer((req, res) => {
    if (req.url === "/app.css") { res.writeHead(200, { "Content-Type": "text/css" }); res.end(css); return; }
    if (req.url === "/app.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      res.end(js);
      return;
    }
    if (req.url === "/api/auth/sign-in/email" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        const value = JSON.parse(body);
        if (value.email !== "host@example.invalid" || value.password !== "synthetic-pass") {
          res.writeHead(401).end();
          return;
        }
        state.valid = true;
        res.writeHead(204, { "Set-Cookie": "session=synthetic; Path=/; HttpOnly; SameSite=Strict" }).end();
      });
      return;
    }
    if (req.url === "/api/auth/sign-out" && req.method === "POST") {
      state.valid = false;
      res.writeHead(204, { "Set-Cookie": "session=; Path=/; HttpOnly; Max-Age=0" }).end();
      return;
    }
    if (req.url === "/api/library") return libraryResponse(req, res, state);
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(
      '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><meta name="quiz-hosted" content="reference"><meta name="quiz-hosted-session" content="cookie"><div id="root"></div><script src="/app.js"></script>',
    );
  });
}

function attachFixtureRouter(io) {
    io.use((socket, next) => {
      if (socket.handshake.auth.fixtureHost) socket.data.principal = { role: "host", account: "synthetic-owner" };
      next();
    });
    hostedRoomRouter(io, () => ({
      quizzes: { get: async () => draft(), cover: async () => undefined, list: async () => [], legacyList: async () => [], saveIfVersion: async () => undefined, deleteIfVersion: async () => false },
      saveReport: () => ({ status: "committed", id: "synthetic" }),
    }), 1, undefined, 1000);
}

async function fixture(t, useRouter = false) {
  const bundle = await build({
    entryPoints: ["src/app.tsx"],
    bundle: true,
    write: false,
    format: "iife",
    outdir: "out",
  });
  const js = bundle.outputFiles.find((file) => file.path.endsWith(".js")).text;
  const css = bundle.outputFiles.find((file) => file.path.endsWith(".css")).text;
  const requests = [];
  const sockets = [];
  const state = { valid: true, requests };
  const http = fixtureServer(js, css, state);
  const io = new Server(http);
  if (useRouter) attachFixtureRouter(io);
  io.on("connection", (socket) => {
    sockets.push({
      auth: socket.handshake.auth,
      cookie: socket.handshake.headers.cookie,
      libraries: requests.length,
    });
    socket.on("active", (_body, ack) => ack({}));
    if (!useRouter) socket.on("join", (body, ack) => ack({ pin: body.pin, token: "synthetic-player" }));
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
    unavailable: (value) => { state.unavailable = value; },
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
  await denied.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.equal(await denied.getByLabel("Password").count(), 1);
  assert.equal(sockets.length, before);
  renew();
  const revoked = await context.newPage();
  const admitted = once(io, "connection");
  await revoked.goto(origin);
  const [serverSocket] = await admitted;
  await revoked.getByRole("button", { name: "Create quiz" }).waitFor();
  expire();
  serverSocket.disconnect(true);
  await revoked.getByRole("button", { name: "Try again", exact: true }).click();
  await revoked.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.equal(await revoked.getByLabel("Password").count(), 1);
});

test("temporary session outage offers retry without signing out", async (t) => {
  const { origin, context, unavailable, sockets } = await fixture(t);
  unavailable(true);
  const page = await context.newPage();
  await page.goto(origin);
  await page.getByRole("button", { name: "Try again", exact: true }).waitFor();
  assert.equal(sockets.length, 0);
  unavailable(false);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await page.getByRole("button", { name: "Create quiz" }).waitFor();
});

test("host sign in links to anonymous guest join without another session fetch", async (t) => {
  const { origin, context, expire, requests, sockets, io } = await fixture(t);
  expire();
  const page = await context.newPage();
  await page.goto(origin);
  await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.equal(requests.length, 1);
  const connected = once(io, "connection");
  await page.getByRole("link", { name: "Join a game" }).click();
  await page.getByLabel("Game PIN").waitFor();
  const [serverSocket] = await connected;
  assert.equal(new URL(page.url()).search, "?pin=");
  assert.equal(requests.length, 1);
  assert.deepEqual(sockets[0].auth, { intent: "guest" });
  serverSocket.disconnect(true);
});

test("host sign in fits and stacks at phone width", async (t) => {
  const { origin, context, expire } = await fixture(t);
  expire();
  const page = await context.newPage();
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto(origin);
  const email = page.getByLabel("Email");
  const password = page.getByLabel("Password");
  const button = page.getByRole("button", { name: "Sign in", exact: true });
  await button.waitFor();
  const boxes = await Promise.all([email.locator("..").boundingBox(), password.locator("..").boundingBox(), button.boundingBox()]);
  assert.ok(boxes.every(Boolean));
  for (const field of [email, password]) {
    assert.equal(await field.evaluate((input) => {
      const range = document.createRange();
      range.selectNode(input.parentElement.firstChild);
      return range.getBoundingClientRect().bottom <= input.getBoundingClientRect().top;
    }), true);
  }
  assert.ok(boxes[0].y + boxes[0].height <= boxes[1].y);
  assert.ok(boxes[1].y + boxes[1].height <= boxes[2].y);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});


test("guest reconnects after the real router expires its waiting reservation", async (t) => {
  const { io, origin, context } = await fixture(t, true);
  const host = connect(origin, { auth: { fixtureHost: true }, reconnection: false });
  t.after(() => host.disconnect());
  await once(host, "connect");
  const { pin } = await host.timeout(3000).emitWithAck("start", { id: "a" });
  assert.match(pin, /^\d{6}$/);
  const page = await context.newPage();
  const connected = once(io, "connection");
  await page.goto(origin + "/?pin=" + pin);
  const [first] = await connected;
  const expired = once(first, "disconnect");
  await page.getByLabel("Nickname").fill("Synthetic player");
  await expired;
  await page.getByRole("button", { name: "Reconnect", exact: true }).waitFor();
  assert.equal(await page.getByLabel("Nickname").inputValue(), "Synthetic player");
  assert.equal(await page.getByLabel("Game PIN").inputValue(), pin);
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  await page.getByRole("button", { name: /Join game/ }).click();
  await page.getByText("Synthetic player", { exact: true }).first().waitFor();
  const current = await page.evaluate(() => sessionStorage.getItem("current-game"));
  assert.equal(current, pin);
  await page.reload();
  await page.getByText("Synthetic player", { exact: true }).first().waitFor();
});


test("synthetic login rejects invalid credentials and logout invalidates the old session", async (t) => {
  const { origin, context, sockets, expire } = await fixture(t);
  expire();
  await context.clearCookies();
  const page = await context.newPage();
  await page.goto(origin);
  await page.getByLabel("Email").fill("host@example.invalid");
  await page.getByLabel("Password").fill("incorrect");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("alert").getByText(/Could not sign in/).waitFor();
  assert.equal(sockets.length, 0);
  await page.getByLabel("Password").fill("synthetic-pass");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Create quiz" }).waitFor();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  const old = await fetch(origin + "/api/library", { method: "POST", headers: { "Content-Type": "application/json", Cookie: "session=synthetic" }, body: "{}" });
  assert.equal(old.status, 403);
});
