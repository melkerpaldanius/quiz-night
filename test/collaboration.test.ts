import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { addresses, launch } from "../src/server.ts";
import { starters } from "../src/starter.ts";

let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const click = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();
async function fixture(t: TestContext) {
  const server = await launch(mkdtempSync(join(tmpdir(), "quiz-cohost-")), 0);
  const pages: Page[] = [];
  const errors: Error[] = [];
  t.after(async () => {
    await Promise.all(pages.map((p) => p.close()));
    await server.close();
    assert.deepEqual(errors, []);
  });
  async function open(mobile = false) {
    const p = await browser.newPage(
      mobile ? { viewport: { width: 375, height: 800 } } : {},
    );
    pages.push(p);
    p.setDefaultTimeout(10000);
    p.on("pageerror", (e) => errors.push(e));
    return p;
  }
  const host = await open();
  await host.goto(server.url);
  await host.getByText("My quizzes").waitFor();
  async function pair(fromPinPage = false) {
    await click(host, "Connect");
    // With no physical interface use a host name that cannot bootstrap as laptop.
    if (!addresses().length) {
      await host.route("**/api/network", (route) =>
        route.fulfill({
          json: {
            addresses: ["localhost"],
            port: Number(new URL(server.url).port),
          },
        }),
      );
    }
    await click(host, "Pair device");
    await host.getByText("Pair a trusted device").waitFor();
    const png = PNG.sync.read(
      await host.getByAltText("Scan QR code").screenshot(),
    );
    const url = jsQR(
      new Uint8ClampedArray(png.data),
      png.width,
      png.height,
    )?.data;
    assert.ok(url && url === (await host.locator(".network div").innerText()));
    assert.ok(new URL(url).hash.startsWith("#pair="));
    const cohost = await open(true);
    if (fromPinPage) {
      await cohost.goto(new URL(url).origin);
      await cohost.getByLabel("Game PIN").waitFor();
    }
    await cohost.goto(url);
    await cohost.getByText("My quizzes").waitFor();
    assert.equal(new URL(cohost.url()).hash, "");
    return { cohost, url };
  }
  return { host, pair, open };
}

test("a private pairing QR works once and limits access to the paired tab", async (t) => {
  const { host, pair, open } = await fixture(t);
  const { cohost, url } = await pair();
  await click(cohost, "Connect");
  assert.equal(await cohost.getByText("Pair device").count(), 0);
  await cohost.reload();
  await cohost.getByText("My quizzes").waitFor();
  const other = await open(true);
  await other.goto(url);
  await other.getByText(/expired or already used/i).waitFor();
  await other.reload();
  await other.getByLabel("Game PIN").waitFor();
  await host.reload();
  await host.getByText("My quizzes").waitFor();
});

test("paired host keeps access after a transient library download failure", async (t) => {
  const { pair } = await fixture(t);
  const { cohost } = await pair();
  await cohost.route("**/api/library", (r) => r.abort(), { times: 1 });
  await cohost.reload();
  await cohost
    .getByRole("alert")
    .filter({ hasText: /check your Wi-Fi/i })
    .waitFor();
  await cohost.reload();
  await cohost.getByText("My quizzes").waitFor();
});

test("two independent editors can preserve both changes after a version conflict", async (t) => {
  const { host, pair } = await fixture(t);
  const { cohost } = await pair();
  await click(host, "Library");
  for (const [p, title] of [
    [host, "Laptop copy"],
    [cohost, "Phone copy"],
  ] as const) {
    await click(p, "Edit quiz");
    await p.getByLabel("Quiz title").fill(title);
  }
  await click(host, "Save quiz");
  await host.getByRole("heading", { name: "Laptop copy" }).waitFor();
  await click(cohost, "Save quiz");
  await cohost
    .getByRole("alert")
    .filter({ hasText: /changed on another device/i })
    .waitFor();
  await click(cohost, "Copy quiz");
  const backup = await cohost.getByLabel("Quiz JSON").inputValue();
  await cohost.reload();
  await click(cohost, "Import or paste");
  await cohost.getByLabel("Paste questions").fill(backup);
  await click(cohost, "Insert questions");
  await click(cohost, "Save quiz");
  await cohost.getByRole("heading", { name: "Phone copy" }).waitFor();
  await host.reload();
  await host.getByRole("button", { name: /Phone copy/ }).waitFor();
  await host.getByRole("button", { name: /Laptop copy/ }).waitFor();
  assert.equal(await host.locator(".pack").count(), starters.length + 1);
});

test("the empty library persists across reload and accepts a photo quiz export as a fresh copy", async (t) => {
  const { host } = await fixture(t);
  await click(host, "Create quiz");
  await host.getByLabel("Quiz title").fill("Picture pack");
  await host.getByLabel("Question", { exact: true }).fill("What colour?");
  await host.getByLabel("Answer 1", { exact: true }).fill("Blue");
  await host.getByLabel("Answer 2", { exact: true }).fill("Yellow");
  const pic = {
    name: "photo.png",
    mimeType: "image/png",
    buffer: await host.screenshot({
      clip: { x: 0, y: 0, width: 60, height: 60 },
    }),
  };
  for (const label of ["Question photo", "Answer 2 photo"]) {
    await host.getByLabel(label, { exact: true }).setInputFiles(pic);
    await host.getByRole("img", { name: label }).waitFor();
  }
  await click(host, "Save quiz");
  await host.getByRole("heading", { name: "Picture pack" }).waitFor();
  async function download() {
    const next = host.waitForEvent("download");
    await click(host, "Export");
    return readFileSync(await (await next).path());
  }
  const first = await download();
  const initial = JSON.parse(first.toString());
  assert.match(initial.questions[0].image, /^data:image\/jpeg/);
  assert.equal(
    initial.questions[0].options[1].image,
    initial.questions[0].image,
  );
  host.on("dialog", (dialog) => dialog.accept());
  for (let n = starters.length + 1; n > 0; n--) {
    await click(host, "Delete quiz");
    await host
      .locator(".pack")
      .nth(n - 1)
      .waitFor({ state: "detached" });
  }
  await host.reload();
  await host.getByText("Create or import your first quiz.").waitFor();
  await click(host, "Import or paste");
  await host.getByLabel("Import quiz", { exact: true }).setInputFiles({
    name: "pack.json",
    mimeType: "application/json",
    buffer: first,
  });
  await host.getByRole("img", { name: "Question photo" }).waitFor();
  await click(host, "Save quiz");
  await host.getByRole("heading", { name: "Picture pack" }).waitFor();
  const restored = JSON.parse((await download()).toString());
  assert.notEqual(restored.id, initial.id);
  assert.deepEqual(restored, { ...initial, id: restored.id });
});

test("pasting a pairing URL into the existing PIN page redeems it and hides the secret", async (t) => {
  const { pair } = await fixture(t);
  const { cohost } = await pair(true);
  await cohost.evaluate(() => {
    sessionStorage.host = "no-longer-valid";
  });
  await cohost.reload();
  await cohost.getByText(/Pair this device again/).waitFor();
  await cohost.reload();
  await cohost.getByLabel("Game PIN").waitFor();
});

test("a completed save does not expose stale export or game controls before refresh", async (t) => {
  const { host } = await fixture(t);
  await click(host, "Edit quiz");
  await host.getByLabel("Quiz title").fill("Updated");
  const pending = Promise.withResolvers<void>();
  await host.route(
    "**/api/library",
    async (route) => {
      await pending.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const refresh = host.waitForRequest("**/api/library");
  await click(host, "Save quiz");
  await refresh;
  try {
    assert.equal(
      await host.getByRole("button", { name: "Export" }).isVisible(),
      false,
    );
    assert.equal(
      await host.getByRole("button", { name: "Start game" }).isVisible(),
      false,
    );
  } finally {
    pending.resolve();
  }
  await host.getByRole("heading", { name: "Updated" }).waitFor();
});

test("invalid imports keep the active draft and provide actionable feedback", async (t) => {
  const { host } = await fixture(t);
  await click(host, "Edit quiz");
  await host.getByLabel("Quiz title").fill("Keep my changes");
  for (const [data, message] of [
    ["not a quiz", /Quiz Night JSON/],
    [JSON.stringify({ ...starters[0], questions: [] }), /questions/i],
  ] as const) {
    await host.getByLabel("Import quiz", { exact: true }).setInputFiles({
      name: "wrong.json",
      mimeType: "application/json",
      buffer: Buffer.from(data),
    });
    await host.getByRole("alert").filter({ hasText: message }).waitFor();
    assert.equal(
      await host.getByLabel("Quiz title").inputValue(),
      "Keep my changes",
    );
  }
  await click(host, "Save quiz");
  await host.getByRole("heading", { name: "Keep my changes" }).waitFor();
});

test("saved edits stay selected and editable when the subsequent library refresh fails", async (t) => {
  const { host } = await fixture(t);
  await click(host, "Edit quiz");
  await host.getByLabel("Quiz title").fill("Saved despite interruption");
  await host.route("**/api/library", (route) => route.abort(), { times: 1 });
  await click(host, "Save quiz");
  await host.getByRole("alert").waitFor();
  assert.equal(
    await host.locator(".cover h2").innerText(),
    "Saved despite interruption",
  );
  await click(host, "Edit quiz");
  assert.equal(
    await host.getByLabel("Quiz title").inputValue(),
    "Saved despite interruption",
  );
  await host.getByLabel("Quiz title").fill("Saved again");
  await click(host, "Save quiz");
  await host.getByRole("heading", { name: "Saved again" }).waitFor();
  await click(host, "Refresh library");
  await host.getByRole("heading", { name: "Saved again" }).waitFor();
});
