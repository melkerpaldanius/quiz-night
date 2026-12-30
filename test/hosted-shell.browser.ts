import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { chromium, firefox, webkit } from "playwright";
import { io } from "socket.io-client";
import { hostedNode } from "../src/hostedNode.ts";
import {
  composeIdentity,
  type AccountId,
  type HostedIdentity,
} from "../src/identity.ts";
import { asyncQuizStorage, OwnerScopedStore } from "../src/store.ts";
import { ownerScopedReports } from "../src/liveReportStorage.ts";
import { scopedSessions } from "../src/submissions.ts";
import { draft, question } from "./evening.ts";

const engines = { chromium, firefox, webkit };
const engine = (process.argv[2] ?? "chromium") as keyof typeof engines;
const owner = "synthetic-owner" as AccountId;

// The production identity requires HTTPS. This fixture permits only its exact
// loopback origin so the browser can exercise the real HTTP/socket boundary.
function loopbackIdentity(
  origin: () => string,
  revokedTokens: Set<string>,
): HostedIdentity {
  const verified = composeIdentity({
    profile: "hosted",
    origins: ["https://fixture.invalid"],
    now: () => 10,
    async resolve(credential) {
      if (
        !["synthetic-host", "lease-host", "expired", "revoked"].includes(
          credential,
        )
      )
        return;
      return {
        principal: { role: "host", account: owner },
        expiresAt: credential === "expired" ? 10 : 20,
        revoked: credential === "revoked" || revokedTokens.has(credential),
      };
    },
  });
  return {
    profile: "hosted",
    allowsOrigin: (value) => value === origin(),
    identifyHost: (request) =>
      request.origin === origin()
        ? verified.identifyHost({
            origin: "https://fixture.invalid",
            credential: request.credential,
          })
        : Promise.resolve(undefined),
    authorize: async () => undefined,
  };
}

function createHostedFixture(
  db: DatabaseSync,
  store: OwnerScopedStore,
  origin: () => string,
  revokedTokens: Set<string>,
) {
  const sessions = scopedSessions(db, store);

  const node = hostedNode({
    identity: loopbackIdentity(origin, revokedTokens),
    owner,
    now: () => 1,
    guestSessions: sessions.guest,
    async ownerData() {
      return {
        store: asyncQuizStorage(store),
        hostSessions: sessions.host(owner),
      };
    },
    bindRoom() {
      return {
        quizzes: asyncQuizStorage(store),
        saveReport: ownerScopedReports(db, store, owner).save,
      };
    },
  });
  return node;
}

async function hostedFixture(
  t: TestContext,
  quiz = draft({ id: "quiz", questions: [question()] }),
) {
  const cleanups: Array<() => void | Promise<void>> = [];
  t.after(async () => {
    const errors: unknown[] = [];
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length)
      throw new AggregateError(errors, "Fixture cleanup failed");
  });
  const dir = mkdtempSync(join(tmpdir(), "quiz-hosted-browser-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(":memory:");
  cleanups.push(() => db.close());
  const store = new OwnerScopedStore(dir, owner);
  cleanups.push(() => store.close());
  store.save(quiz);
  let origin = "";
  const revokedTokens = new Set<string>();
  const node = createHostedFixture(db, store, () => origin, revokedTokens);
  cleanups.push(async () => {
    await node.socketServer.close();
  });
  node.http.listen(0, "127.0.0.1");
  await once(node.http, "listening");
  const address = node.http.address();
  assert.ok(address && typeof address === "object");
  origin = `http://127.0.0.1:${address.port}`;
  const host = io(origin, {
    auth: { token: "synthetic-host" },
    extraHeaders: { Origin: origin },
    transports: ["websocket"],
  });
  cleanups.push(() => {
    host.disconnect();
  });
  await new Promise<void>((resolve, reject) => {
    host.once("connect", resolve);
    host.once("connect_error", reject);
  });
  const { pin } = await host.timeout(3000).emitWithAck("start", { id: "quiz" });
  assert.match(pin, /^\d{6}$/);
  return { origin, pin, revokedTokens, node, host };
}

test("hosted shell admits an anonymous browser guest", async (t) => {
  const { origin, pin } = await hostedFixture(t);
  const browser = await engines[engine].launch(
    process.env.QUIZ_BROWSER_PATH
      ? { executablePath: process.env.QUIZ_BROWSER_PATH }
      : {},
  );
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !message.location().url.endsWith("/favicon.ico")
    )
      errors.push(message.text());
  });
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/"))
      apiRequests.push(new URL(request.url()).pathname);
  });
  await page.addInitScript(() => {
    sessionStorage.host = "local-stale";
  });
  await page.goto(`${origin}/?pin=${pin}#pair=sample`);
  await page.getByLabel("Nickname").fill("Guest");
  await page.getByRole("button", { name: "Join game" }).click();
  await page.getByText("You're in! Waiting for the host to start.").waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(apiRequests, []);
  assert.equal(new URL(page.url()).hash, "");
});

test("hosted guest reconnect keeps unrevealed text answers private", async (t) => {
  const quiz = draft({
    id: "quiz",
    questions: [
      question({
        type: "text",
        prompt: "Synthetic question?",
        options: [],
        correct: "SYNTHETIC-SECRET-ANSWER",
        accept: ["SYNTHETIC-SECRET-ALIAS"],
      }),
    ],
  });
  const { origin, pin, host } = await hostedFixture(t, quiz);
  const browser = await engines[engine].launch(
    process.env.QUIZ_BROWSER_PATH
      ? { executablePath: process.env.QUIZ_BROWSER_PATH }
      : {},
  );
  t.after(() => browser.close());
  const page = await browser.newPage();
  const frames: string[] = [];
  page.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => frames.push(String(payload))),
  );
  await page.goto(`${origin}/?pin=${pin}`);
  await page.getByLabel("Nickname").fill("Synthetic guest");
  await page.getByRole("button", { name: "Join game" }).click();
  await page.getByText("You're in! Waiting for the host to start.").waitFor();
  assert.deepEqual(
    await host
      .timeout(3000)
      .emitWithAck("next", { pin, index: 0, phase: "lobby" }),
    {},
  );
  await page.getByText("Synthetic question?").waitFor();
  await page.reload();
  await page.getByText("Synthetic question?").waitFor();
  await page.getByLabel("Your answer").fill("Wrong answer");
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page.locator(".receipt").waitFor();
  assert.ok(frames.some((frame) => frame.includes("Synthetic question?")));
  for (const secret of ["SYNTHETIC-SECRET-ANSWER", "SYNTHETIC-SECRET-ALIAS"])
    assert.equal(
      frames.some((frame) => frame.includes(secret)),
      false,
    );
});

test("hosted owner entry does not use local pairing or bootstrap", async (t) => {
  const { origin } = await hostedFixture(t);
  const browser = await engines[engine].launch(
    process.env.QUIZ_BROWSER_PATH
      ? { executablePath: process.env.QUIZ_BROWSER_PATH }
      : {},
  );
  t.after(() => browser.close());
  const page = await browser.newPage();
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/"))
      apiRequests.push(new URL(request.url()).pathname);
  });
  await page.goto(origin + "/#pair=sample");
  await page.getByText("Host sign-in is not available yet.").waitFor();
  assert.deepEqual(apiRequests, []);
});

test("hosted assignment link opens for an anonymous browser", async (t) => {
  const { origin } = await hostedFixture(t);
  const response = await fetch(origin + "/api/assign", {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      Authorization: "Bearer synthetic-host",
    },
    body: JSON.stringify({ id: "quiz" }),
  });
  assert.equal(response.status, 200);
  const { id } = (await response.json()) as { id: string };
  const browser = await engines[engine].launch(
    process.env.QUIZ_BROWSER_PATH
      ? { executablePath: process.env.QUIZ_BROWSER_PATH }
      : {},
  );
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`${origin}/?task=${id}`);
  await page.getByText("Which one?").waitFor({ timeout: 5000 });
  await page.getByLabel("Your name").fill("Guest");
  await page.locator("button.vote-tile").first().click();
  await page.getByRole("button", { name: "Submit assignment" }).click();
  await page
    .getByRole("heading", { name: "Submitted" })
    .waitFor({ timeout: 5000 });
});

test("a trusted hosted credential source opens the owner library", async (t) => {
  const { origin } = await hostedFixture(t);
  const { build } = await import("esbuild");
  const built = await build({
    entryPoints: ["src/app.tsx"],
    bundle: true,
    write: false,
    outfile: "out/app.js",
    format: "iife",
    plugins: [
      {
        name: "synthetic-host-credentials",
        setup(build) {
          build.onResolve({ filter: /^\.\/hostedCredentials\.ts$/ }, () => ({
            path: "fixture",
            namespace: "fixture",
          }));
          build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents:
              'export async function hostedCredentials() { return "synthetic-host"; }',
            loader: "js",
          }));
        },
      },
    ],
  });
  const js = built.outputFiles.find((file) => file.path.endsWith(".js"));
  assert.ok(js);
  const browser = await engines[engine].launch(
    process.env.QUIZ_BROWSER_PATH
      ? { executablePath: process.env.QUIZ_BROWSER_PATH }
      : {},
  );
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("**/app.js", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: js.text,
    }),
  );
  const localCalls: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (["/api/bootstrap", "/api/redeem", "/api/network"].includes(path))
      localCalls.push(path);
  });
  await page.goto(origin + "/");
  await page
    .getByRole("button", { name: "Create quiz" })
    .waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: /Resume game/ }).click();
  await page.getByRole("button", { name: "Start quiz" }).waitFor();
  assert.deepEqual(localCalls, []);
});

async function assertNoHostSocket(origin: string, credential: string) {
  const client = io(origin, {
    auth: { token: credential },
    extraHeaders: { Origin: origin },
    transports: ["websocket"],
  });
  try {
    await new Promise<void>((resolve, reject) => {
      client.once("connect", resolve);
      client.once("connect_error", reject);
    });
    assert.equal(
      (await client.timeout(3000).emitWithAck("active", {})).error,
      "Host only",
    );
  } finally {
    client.disconnect();
  }
}

async function rotatingFixtureBundle(
  next = "synthetic-host",
  initial = "expired",
) {
  const { build } = await import("esbuild");
  const built = await build({
    entryPoints: ["src/app.tsx"],
    bundle: true,
    write: false,
    outfile: "out/app.js",
    plugins: [
      {
        name: "rotating-fixture",
        setup(build) {
          build.onResolve({ filter: /^\.\/hostedCredentials\.ts$/ }, () => ({
            path: "fixture",
            namespace: "fixture",
          }));
          build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents: `let n=0; export async function hostedCredentials() { document.documentElement.dataset.fixtureRefreshCount = String(++n); return n === 1 ? ${JSON.stringify(initial)} : ${JSON.stringify(next)}; }`,
            loader: "js",
          }));
        },
      },
    ],
  });
  const js = built.outputFiles.find((file) => file.path.endsWith(".js"));
  assert.ok(js);
  return js;
}

test("expired hosted credential refreshes without local APIs", async (t) => {
  const { origin } = await hostedFixture(t);
  for (const credential of ["expired", "revoked"]) {
    const response = await fetch(origin + "/api/library", {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        Authorization: `Bearer ${credential}`,
      },
      body: "{}",
    });
    assert.equal(response.status, 403);
    await assertNoHostSocket(origin, credential);
  }
  const js = await rotatingFixtureBundle();
  const browser = await engines[engine].launch(
    process.env.QUIZ_BROWSER_PATH
      ? { executablePath: process.env.QUIZ_BROWSER_PATH }
      : {},
  );
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("**/app.js", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: js.text,
    }),
  );
  const statuses: number[] = [];
  const forbidden: string[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/api/library")
      statuses.push(response.status());
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      ["/api/bootstrap", "/api/redeem", "/api/network"].includes(
        url.pathname,
      ) ||
      url.search.includes("expired") ||
      url.search.includes("synthetic-host")
    )
      forbidden.push(url.pathname);
  });
  await page.goto(origin + "/");
  await page
    .getByRole("button", { name: "Create quiz" })
    .waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: /Resume game/ }).click();
  await page.getByRole("button", { name: "Start quiz" }).waitFor();
  assert.deepEqual(statuses, [403, 200]);
  assert.deepEqual(forbidden, []);
});

test("unavailable hosted refresh cannot open owner data", async (t) => {
  const { origin } = await hostedFixture(t);
  const js = await rotatingFixtureBundle("");
  const browser = await engines[engine].launch(
    process.env.QUIZ_BROWSER_PATH
      ? { executablePath: process.env.QUIZ_BROWSER_PATH }
      : {},
  );
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("**/app.js", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: js.text,
    }),
  );
  const calls: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/")) calls.push(path);
  });
  await page.goto(origin + "/");
  await page
    .getByRole("alert")
    .getByText("Access denied.")
    .waitFor({ timeout: 5000 });
  assert.deepEqual(calls, ["/api/library"]);
});

test(
  "an admitted host is disconnected after its credential is revoked",
  { timeout: 45000 },
  async (t) => {
    const { origin, pin, revokedTokens } = await hostedFixture(t);
    const client = io(origin, {
      auth: { token: "lease-host" },
      extraHeaders: { Origin: origin },
      transports: ["websocket"],
      reconnection: false,
    });
    t.after(() => {
      client.disconnect();
    });
    await new Promise<void>((resolve, reject) => {
      client.once("connect", resolve);
      client.once("connect_error", reject);
    });
    assert.equal(
      (await client.timeout(3000).emitWithAck("resume", { pin })).error,
      undefined,
    );
    const disconnected = new Promise<void>((resolve) =>
      client.once("disconnect", () => resolve()),
    );
    revokedTokens.add("lease-host");
    const denied = await fetch(origin + "/api/library", {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        Authorization: "Bearer lease-host",
      },
      body: "{}",
    });
    assert.equal(denied.status, 403);
    await disconnected;
    await assertNoHostSocket(origin, "lease-host");
    const renewed = io(origin, {
      auth: { token: "synthetic-host" },
      extraHeaders: { Origin: origin },
      transports: ["websocket"],
    });
    t.after(() => {
      renewed.disconnect();
    });
    await new Promise<void>((resolve, reject) => {
      renewed.once("connect", resolve);
      renewed.once("connect_error", reject);
    });
    assert.equal(
      (await renewed.timeout(3000).emitWithAck("resume", { pin })).error,
      undefined,
    );
  },
);

test(
  "a hosted owner refreshes after the server revokes its socket",
  { timeout: 40000 },
  async (t) => {
    const { origin, revokedTokens, node } = await hostedFixture(t);
    const js = await rotatingFixtureBundle("synthetic-host", "lease-host");
    const browser = await engines[engine].launch(
      process.env.QUIZ_BROWSER_PATH
        ? { executablePath: process.env.QUIZ_BROWSER_PATH }
        : {},
    );
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.route("**/app.js", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/javascript",
        body: js.text,
      }),
    );
    const refreshed = new Promise<void>((resolve) => {
      node.socketServer.on("connection", (socket) => {
        if (socket.handshake.auth.token === "synthetic-host") resolve();
      });
    });
    await page.goto(origin + "/");
    await page
      .getByRole("button", { name: "Create quiz" })
      .waitFor({ timeout: 5000 });
    revokedTokens.add("lease-host");
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        refreshed,
        new Promise<never>((_, reject) => {
          deadline = setTimeout(
            () =>
              reject(
                Error("host did not reconnect with refreshed credentials"),
              ),
            20000,
          );
        }),
      ]);
    } finally {
      clearTimeout(deadline);
    }
    await page.getByRole("button", { name: /Resume game/ }).click();
    await page.getByRole("button", { name: "Start quiz" }).waitFor();
  },
);

test("unchanged or absent hosted credentials do not reconnect a server-disconnected socket", async (t) => {
  const { origin, node } = await hostedFixture(t);
  const browser = await engines[engine].launch(
    process.env.QUIZ_BROWSER_PATH
      ? { executablePath: process.env.QUIZ_BROWSER_PATH }
      : {},
  );
  t.after(() => browser.close());
  for (const next of ["lease-host", ""]) {
    const js = await rotatingFixtureBundle(next, "lease-host");
    const page = await browser.newPage();
    await page.route("**/app.js", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/javascript",
        body: js.text,
      }),
    );
    let connections = 0;
    const onConnection = (socket: import("socket.io").Socket) => {
      if (socket.handshake.auth.token === "lease-host") connections++;
    };
    node.socketServer.on("connection", onConnection);
    await page.goto(origin + "/");
    await page
      .getByRole("button", { name: "Create quiz" })
      .waitFor({ timeout: 5000 });
    const host = [...node.socketServer.sockets.sockets.values()].find(
      (socket) => socket.handshake.auth.token === "lease-host",
    );
    assert.ok(host);
    host.disconnect(true);
    await page.waitForFunction(
      () => document.documentElement.dataset.fixtureRefreshCount === "2",
    );
    assert.equal(connections, 1);
    assert.equal(host.connected, false);
    node.socketServer.off("connection", onConnection);
    await page.close();
  }
});
