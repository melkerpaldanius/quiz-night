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
import type { AccountId, HostedIdentity } from "../src/identity.ts";
import { asyncQuizStorage, OwnerScopedStore } from "../src/store.ts";
import { ownerScopedReports } from "../src/liveReportStorage.ts";
import { scopedSessions } from "../src/submissions.ts";
import { draft, question } from "./evening.ts";

const engines = { chromium, firefox, webkit };
const engine = (process.argv[2] ?? "chromium") as keyof typeof engines;
const owner = "synthetic-owner" as AccountId;

// The production identity requires HTTPS. This fixture permits only its exact
// loopback origin so the browser can exercise the real HTTP/socket boundary.
function loopbackIdentity(origin: () => string): HostedIdentity {
  return {
    profile: "hosted",
    allowsOrigin: (value) => value === origin(),
    async identifyHost(request) {
      return request.origin === origin() &&
        request.credential === "synthetic-host"
        ? owner
        : undefined;
    },
    async authorize() {
      return undefined;
    },
  };
}

function createHostedFixture(
  db: DatabaseSync,
  store: OwnerScopedStore,
  origin: () => string,
) {
  const sessions = scopedSessions(db, store);

  const node = hostedNode({
    identity: loopbackIdentity(origin),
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

async function hostedFixture(t: TestContext) {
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
  store.save(draft({ id: "quiz", questions: [question()] }));
  let origin = "";
  const node = createHostedFixture(db, store, () => origin);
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
  return { origin, pin };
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
