import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, firefox, webkit } from "playwright";
import { launch } from "../src/server.ts";

const engines = { chromium, firefox, webkit };
const engine = (process.argv[2] ?? "chromium") as keyof typeof engines;

test("pairing from a PIN page immediately opens the host session", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-pairing-"));
  const server = await launch(dir, 0);
  t.after(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const browser = await engines[engine].launch(
    process.env.QUIZ_BROWSER_PATH
      ? { executablePath: process.env.QUIZ_BROWSER_PATH }
      : {},
  );
  t.after(() => browser.close());
  const response = await fetch(server.url + "/api/pair", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + server.secret,
    },
    body: "{}",
  });
  assert.equal(response.status, 200);
  const { key } = await response.json();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(server.url + "/?pin=1234");
  await page.getByLabel("Game PIN").waitFor();
  await page.evaluate((fragment) => {
    location.hash = fragment;
  }, "pair=" + key);
  await page.getByRole("button", { name: "Create quiz" }).waitFor();
  assert.equal(
    new URL(page.url()).pathname +
      new URL(page.url()).search +
      new URL(page.url()).hash,
    "/",
  );
  assert.ok(await page.evaluate(() => sessionStorage.host));
});
