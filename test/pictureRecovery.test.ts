import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { launch } from "../src/server.ts";
import { starters } from "../src/starter.ts";

const photo = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
async function savePhotoQuiz(app: { url: string; secret: string }) {
  const q = starters[0].questions[0];
  const quiz = {
    ...starters[0],
    id: "picture-check",
    questions: [
      {
        ...q,
        seconds: 20,
        image: photo,
        options: q.options.map((o) => ({ ...o, image: photo })),
      },
    ],
  };
  const r = await fetch(app.url + "/api/save", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      authorization: "Bearer " + app.secret,
    },
    body: JSON.stringify({ quiz }),
  });
  assert.ok(r.ok);
  return quiz.questions[0];
}

async function room(t: test.TestContext) {
  const app = await launch(mkdtempSync(join(tmpdir(), "photo-recovery-")), 0);
  t.after(() => app.close());
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const host = await browser.newPage();
  const phone = await browser.newPage({
    viewport: { width: 360, height: 720 },
  });
  const q = await savePhotoQuiz(app);
  await host.goto(app.url);
  await host.getByText("Start game").click();
  const pin = (await host.locator(".live-ticket strong").innerText()).replace(
    /\D/g,
    "",
  );
  async function start() {
    await phone.goto(app.url + "/?pin=" + pin);
    await phone.getByLabel("Nickname").fill("Player");
    await phone.getByText("Join game").click();
    await host.getByText("Start quiz").click();
  }
  async function check() {
    await phone
      .getByText(q.prompt, { exact: true })
      .waitFor({ timeout: 12000 });
    assert.match(await host.locator(".live-clock").innerText(), /^(19|20)s$/);
    await phone
      .locator(".live img")
      .evaluateAll((els) =>
        Promise.all(els.map((el) => (el as HTMLImageElement).decode())),
      );
    assert.equal(
      await phone.locator(".live img").count(),
      q.options.length + 1,
    );
    await phone.getByText("Istanbul").click();
    await phone.getByText("Answer received").waitFor({ timeout: 2000 });
    await host.getByText(/1 \/ 1 answered/).waitFor({ timeout: 2500 });
  }
  return { host, phone, start, check };
}

test(
  "a stalled first photo request recovers on the affected phone before opening voting",
  { timeout: 24000 },
  async (t) => {
    const { host, phone, start, check } = await room(t);
    const held = Promise.withResolvers<void>();
    let requests = 0,
      hostRequests = 0;
    host.on("request", (r) => {
      if (r.url().includes("/photos/")) hostRequests++;
    });
    await phone.route("**/photos/**", async (r) => {
      if (++requests === 1) {
        await held.promise;
        await r.abort().catch(() => {});
      } else await r.continue();
    });
    try {
      await start();
      await host.getByText(/Waiting for 1 screen/).waitFor({ timeout: 3000 });
      assert.equal(await host.locator(".live-clock").count(), 0);
      await check();
      assert.equal(requests, 2);
      assert.equal(hostRequests, 1);
    } finally {
      held.resolve();
    }
  },
);

test(
  "a dropped picturesReady signal is retried without advancing the round twice",
  { timeout: 21000 },
  async (t) => {
    const { phone, start, check } = await room(t);
    let signals = 0;
    await phone.routeWebSocket("**/socket.io/**", (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((data) => {
        if (String(data).includes('"picturesReady"') && ++signals === 1) return;
        server.send(data);
      });
    });
    await start();
    await check();
    assert.equal(signals, 2);
  },
);

test(
  "persistent failure stops after one retry and leaves the host in control",
  { timeout: 18000 },
  async (t) => {
    const { host, phone, start } = await room(t);
    let attempts = 0;
    await phone.route("**/photos/**", async (route) => {
      attempts++;
      await route.abort();
    });
    await start();
    await phone
      .getByRole("alert")
      .filter({ hasText: /picture failed/i })
      .waitFor({ timeout: 5000 });
    assert.equal(attempts, 2);
    assert.equal(await host.locator(".live-clock").count(), 0);
    await host.getByRole("button", { name: "Start anyway" }).click();
    await host.locator(".live-clock").waitFor({ timeout: 3000 });
    assert.equal(await phone.getByRole("alert").count(), 0);
  },
);

test(
  "a bad image on the first try is retried and the decoded replacement is reused",
  { timeout: 18000 },
  async (t) => {
    const { phone, start, check } = await room(t);
    let attempts = 0;
    await phone.route("**/photos/**", async (route) => {
      if (++attempts === 1)
        await route.fulfill({ body: "broken", contentType: "image/png" });
      else await route.continue();
    });
    await start();
    await check();
    assert.equal(attempts, 2);
  },
);

test(
  "a phone that cannot announce readiness asks for help after two attempts, with no timer running",
  { timeout: 19000 },
  async (t) => {
    const { host, phone, start } = await room(t);
    let signals = 0;
    await phone.routeWebSocket("**/socket.io/**", (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((data) => {
        if (String(data).includes('"picturesReady"')) {
          signals++;
          return;
        }
        server.send(data);
      });
    });
    await start();
    await phone
      .getByRole("alert")
      .filter({ hasText: "No reply from the host" })
      .waitFor({ timeout: 8500 });
    assert.equal(signals, 2);
    assert.equal(await host.locator(".live-clock").count(), 0);
    await host.getByRole("button", { name: "Start anyway" }).click();
    await phone.locator(".live-clock").waitFor({ timeout: 3000 });
    assert.equal(await phone.getByRole("alert").count(), 0);
  },
);
