import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium, type Page } from "playwright";
import { launch } from "../src/server.ts";

const scratch = () => mkdtempSync(join(tmpdir(), "quiz-recovery-"));
async function game(t: test.TestContext) {
  const app = await launch(scratch(), 0);
  t.after(() => app.close());
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const host = await browser.newPage();
  host.setDefaultTimeout(4000);
  await host.goto(app.url);
  await host.getByText("My quizzes").waitFor();
  return { app, host, browser };
}
test("a failed rejoin or changed case keeps the original player's access", async (t) => {
  const { host, app, browser } = await game(t);
  await host.getByText("Start game").click();
  const pin = (await host.locator(".live-ticket strong").innerText()).replace(
    /\s/g,
    "",
  );
  const url = app.url.replace("127.0.0.1", "localhost");
  const context = await browser.newContext();
  context.setDefaultTimeout(4000);
  const first = await context.newPage();
  await first.goto(url + "/?pin=" + pin);
  await first.getByLabel("Nickname").fill("Ari");
  await first.getByText("Join game").click();
  await first.getByText(/Waiting for the host/).waitFor();
  await first.close();
  const rival = await browser.newPage();
  await rival.goto(url + "/?pin=" + pin);
  await rival.getByLabel("Nickname").fill("Bo");
  await rival.getByText("Join game").click();
  await rival.getByText(/Waiting for the host/).waitFor();
  const next = await context.newPage();
  await next.goto(url);
  await next.getByLabel("Game PIN").fill(pin);
  await next.getByLabel("Nickname").fill("Bo");
  await next.getByText("Join game").click();
  await next.getByText(/name is taken/).waitFor();
  await next.getByLabel("Nickname").fill("ari");
  await next.getByText("Join game").click();
  await next.getByText(/Waiting for the host|name is taken/).waitFor();
  assert.match(await next.locator("body").innerText(), /Waiting for the host/);
});
test("a player returns under the same name in the other Unicode spelling", async (t) => {
  const { host, app, browser } = await game(t);
  await host.getByText("Start game").click();
  const code = await host.locator(".live-ticket strong").innerText();
  const pin = code.replace(/\s/g, "");
  const url = app.url.replace("127.0.0.1", "localhost");
  const context = await browser.newContext();
  context.setDefaultTimeout(4000);
  for (const form of ["NFC", "NFD"]) {
    const phone = await context.newPage();
    await phone.goto(url);
    await phone.getByLabel("Game PIN").fill(pin);
    await phone.getByLabel("Nickname").fill("Åsa".normalize(form));
    await phone.getByText("Join game").click();
    await phone.getByText(/Waiting for the host|name is taken/).waitFor();
    assert.match(await phone.locator("body").innerText(), /Waiting for/, form);
    await phone.close();
  }
  await host.getByText("1 joined").waitFor();
});
test("a separate data directory never reuses the other instance's host URL", async (t) => {
  const app = await launch(scratch(), 0);
  t.after(() => app.close());
  const proc = spawn(
    process.execPath,
    [resolve("release/Quiz Night/app/server.mjs")],
    {
      env: {
        QUIZ_DIR: scratch(),
        PORT: new URL(app.url).port,
        QUIZ_NO_OPEN: "1",
      },
    },
  );
  t.after(() => proc.kill());
  let output = "";
  proc.stdout.on("data", (b) => (output += b));
  await once(proc, "exit", { signal: AbortSignal.timeout(5000) });
  assert.ok(
    !output.includes(app.url),
    "Opened a different test directory's server",
  );
});
async function answerInPeace(player: Page) {
  const tile = player.locator("button.vote-tile").first();
  await tile.waitFor();
  // The page has drawn whatever became of the picture. A vote would hide it.
  await player.evaluate(
    () =>
      new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn))),
  );
  assert.equal(await player.getByRole("alert").count(), 0);
  await tile.click();
  await player.getByText("Answer received").waitFor();
}

test("an aborted old picture cannot overwrite the following question with an error", async (t) => {
  const { app, host, browser } = await game(t);
  const player = await browser.newPage();
  const quiz = {
    title: "Two rounds",
    id: "two",
    music: false,
    theme: "#5937DC",
    questions: ["Round I", "Round II"].map((prompt, i) => ({
      type: "single",
      prompt,
      options: [{ text: "One" }, { text: "Two" }],
      correct: [0],
      seconds: 45,
      ...(!i
        ? {
            image: "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
          }
        : {}),
    })),
  };
  const response = await fetch(app.url + "/api/save", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + app.secret,
    },
    body: JSON.stringify({ quiz }),
  });
  assert.ok(response.ok);
  await host.reload();
  await host.getByText("Start game").click();
  const pin = (await host.locator(".live-ticket strong").innerText()).replace(
    /\s/g,
    "",
  );
  await player.goto(app.url + "/?pin=" + pin);
  await player.getByLabel("Nickname").fill("Ari");
  await player.getByText("Join game").click();
  const gate = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<void>();
  await player.route(
    "**/photos/*",
    async (route) => {
      pending.resolve();
      await gate.promise;
      await route.abort();
    },
    { times: 1 },
  );
  await host.getByText("Start quiz").click();
  await pending.promise;
  await host.getByRole("button", { name: "Start anyway" }).click();
  await answerInPeace(player);
  await host.getByText("Reveal answers").click();
  await host.getByText("Next question").click({ timeout: 6500 });
  await player.getByText("Round II").waitFor();
  gate.resolve();
  await answerInPeace(player);
});
test("the host computer goes on after a restart, with its draft and with a new game", async (t) => {
  const dir = scratch();
  let app = await launch(dir, 0);
  const port = Number(new URL(app.url).port);
  t.after(() => app.close());
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(app.url);
  const press = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await press("Edit quiz");
  await page.getByLabel("Quiz title").fill("An hour of work");
  await app.close();
  app = await launch(dir, port);
  await press("Save quiz");
  await page.getByRole("heading", { name: "An hour of work" }).waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);
  // Without a save in between, the game connection has to notice by itself.
  await app.close();
  app = await launch(dir, port);
  await page.waitForResponse((r) => r.url().endsWith("/api/bootstrap"));
  await page.waitForResponse((r) => r.url().endsWith("/api/network"));
  await press("Start game");
  await page.getByText("0 joined").waitFor();
});
