import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { launch } from "../src/server.ts";
import { starters } from "../src/starter.ts";
import type { Quiz, Question } from "../src/types.ts";

const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

async function browserFixture(t: test.TestContext) {
  const server = await launch(mkdtempSync(tmpdir() + "/browser-"), 0);
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  return { server, browser };
}

async function saveAndStart(
  host: Page,
  server: Awaited<ReturnType<typeof launch>>,
  quiz: Quiz,
) {
  const res = await fetch(server.url + "/api/save", {
    method: "POST",
    headers: {
      authorization: "Bearer " + server.secret,
      "content-type": "application/json",
    },
    body: JSON.stringify({ quiz }),
  });
  assert.equal(res.status, 200);
  await host.goto(server.url);
  await host.getByRole("button", { name: "Start game", exact: true }).click();
  const pin = (await host.locator(".live-ticket strong").innerText()).replace(
    /\s/g,
    "",
  );
  assert.match(pin, /^\d{6}$/);
  return server.url + "/?pin=" + pin;
}

function pictureQuiz(): Quiz {
  return {
    ...starters[0],
    id: "demo",
    title: "Picture test",
    questions: starters[0].questions.slice(0, 2).map((q) => ({
      ...q,
      image,
      options: q.options.map((o) => ({ ...o, image })),
    })),
  };
}

async function checkPictureQuestion(page: Page, q: Question) {
  await page.getByText(q.prompt, { exact: true }).waitFor();
  assert.equal(await page.locator(".vote-tile").count(), q.options.length);
  assert.ok(
    await page
      .locator("img")
      .evaluateAll(
        (imgs) =>
          imgs.length > 1 &&
          imgs.every(
            (i) => i instanceof HTMLImageElement && i.naturalWidth > 0,
          ),
      ),
  );
}

test("offline assets, host and two independent phone screens through podium", async (t) => {
  const { server, browser } = await browserFixture(t);
  const host = await browser.newPage();
  const phones = await Promise.all(
    [360, 390].map((width) =>
      browser.newPage({ viewport: { width, height: 800 } }),
    ),
  );
  const errors: string[] = [];
  for (const page of [host, ...phones]) {
    page.setDefaultTimeout(7500);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (r) =>
      r.request().url().startsWith(server.url) ? r.continue() : r.abort(),
    );
  }
  const quiz = pictureQuiz();
  const link = await saveAndStart(host, server, quiz);
  const click = (name: string) =>
    host.getByRole("button", { name, exact: true }).click();
  for (const [i, page] of phones.entries()) {
    await page.goto(link);
    await page.getByLabel("Nickname").fill("Player " + i);
    await page.getByRole("button", { name: "Join game" }).click();
  }
  await host.getByText("2 joined").waitFor();
  await click("Start quiz");
  for (const [j, q] of quiz.questions.entries()) {
    for (const page of [host, ...phones]) {
      await checkPictureQuestion(page, q);
    }
    for (const page of phones) {
      await page.locator(".vote-tile").nth(Number(q.correct[0])).click();
      await page.getByText("Answer received").waitFor();
    }
    if (j === 0) {
      await phones[0].reload();
      await phones[0].getByText("Answer received").waitFor();
      assert.equal(
        await phones[0].locator(".receipt h2").innerText(),
        "Answer received",
      );
    }
    await click("Reveal answers");
    await click(
      j === quiz.questions.length - 1 ? "Show podium" : "Next question",
    );
  }
  await host.getByText("Final scores").waitFor();
  await click("Finish");
  await click("Reports");
  await host.getByText("Player 0", { exact: false }).first().waitFor();
  for (const { prompt } of quiz.questions)
    await host
      .locator("details details summary")
      .filter({ hasText: prompt })
      .waitFor();
  assert.deepEqual(errors, []);
});
test("solo practice, flashcards and a self-paced assignment", async (t) => {
  const { server, browser } = await browserFixture(t);
  const host = await browser.newPage();
  host.setDefaultTimeout(4000);
  const click = (name: string) =>
    host.getByRole("button", { name, exact: true }).click();
  await host.goto(server.url);
  await click("Practice");
  await host.getByText("Istanbul").click();
  await host.getByText("Correct!").waitFor();
  await click("Library");
  await click("Flashcards");
  await click("Show answer");
  await host.getByText("Istanbul").waitFor();
  await click("Library");
  await click("Assign");
  const link = await host.locator(".network div").innerText();
  const phone = await browser.newPage({
    viewport: { width: 360, height: 760 },
  });
  phone.setDefaultTimeout(4000);
  await phone.goto(server.url + new URL(link).search);
  await phone.getByLabel("Your name").fill("Alex");
  await phone.route(
    "**/api/submit",
    async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.abort("failed");
    },
    { times: 1 },
  );
  for (const [i, q] of starters[0].questions.entries()) {
    await phone.locator(".vote-tile").nth(Number(q.correct[0])).click();
    await phone
      .getByRole("button", { name: i === 14 ? "Submit assignment" : "Next" })
      .click();
  }
  await phone.getByRole("alert").waitFor();
  await phone.getByRole("button", { name: "Submit assignment" }).click();
  await phone.getByText("15000 points").waitFor();
  await click("Reports");
  await host.getByText("Alex · 15000 pts").waitFor();
  assert.equal(await host.locator("details.sheet").count(), 1);
});

test("an interrupted script download shows a retry link that preserves the game PIN", async (t) => {
  const { server, browser } = await browserFixture(t);
  const p = await browser.newPage({ viewport: { width: 360, height: 740 } });
  p.setDefaultTimeout(2500);
  await p.route("**/app.js", (route) => route.abort(), { times: 1 });
  await p.goto(server.url + "/?pin=123456");
  await p.getByRole("link", { name: "Try again" }).click();
  assert.equal(await p.getByLabel("Game PIN").inputValue(), "123456");
});

test("a phone joins without the modules for drawing QR codes and editing quizzes", async (t) => {
  const { server, browser } = await browserFixture(t);
  const visit = async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(6500);
    const files: string[] = [];
    page.on("request", (r) => files.push(new URL(r.url()).pathname));
    return { page, files };
  };
  const host = await visit();
  const phone = await visit();
  // The first try fails, as when the Wi-Fi drops out for a moment.
  await host.page.route("**/qr.js", (route) => route.abort(), { times: 1 });
  const link = await saveAndStart(host.page, server, starters[0]);
  await host.page.getByText("Could not create QR code.").waitFor();
  await host.page.getByRole("button", { name: "Refresh addresses" }).click();
  await host.page.getByAltText("Scan QR code").waitFor();
  assert.ok(host.files.includes("/qr.js"));
  await phone.page.goto(link);
  await phone.page.getByLabel("Nickname").fill("Pat");
  await phone.page.getByText("Join game").click();
  await phone.page.getByText("You're in!").waitFor();
  assert.ok(phone.files.includes("/app.js"));
  assert.ok(!phone.files.includes("/qr.js"));
  assert.ok(!phone.files.includes("/quiz-file.js"));
});

test(
  "a slow phone downloads the round pictures before a fresh voting timer starts",
  { timeout: 20000 },
  async (t) => {
    const { server, browser } = await browserFixture(t);
    const host = await browser.newPage(),
      phone = await browser.newPage({ viewport: { width: 375, height: 760 } });
    for (const page of [host, phone]) page.setDefaultTimeout(6500);
    const quiz = {
      ...starters[0],
      id: "slow-picture",
      questions: [{ ...starters[0].questions[0], image, seconds: 5 }],
    };
    const link = await saveAndStart(host, server, quiz);
    await phone.goto(link);
    await phone.getByLabel("Nickname").fill("Slow phone");
    await phone.getByText("Join game").click();
    const imageStarted = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    await phone.route(
      "**/photos/*",
      async (route) => {
        imageStarted.resolve();
        await release.promise;
        await route.continue();
      },
      { times: 1 },
    );
    await host.getByText("Start quiz").click();
    await imageStarted.promise;
    try {
      assert.equal(await host.locator(".live-clock").count(), 0);
      await host.getByRole("button", { name: "Start anyway" }).waitFor();
      assert.equal(await phone.locator(".vote-tile").count(), 0);
      assert.equal(await host.getByText(quiz.questions[0].prompt).count(), 0);
    } finally {
      release.resolve();
    }
    for (const page of [phone, host]) {
      const photo = page.locator(".live-prompt img");
      await photo.waitFor();
      assert.equal(
        await photo.evaluate((el) => (el as HTMLImageElement).naturalWidth),
        1,
      );
      assert.equal(await page.locator(".vote-tile img").count(), 0);
    }
    await phone.getByText("Istanbul").click();
    await phone.getByText("Answer received").waitFor();
    assert.equal(await phone.locator(".live-prompt,.vote-tile,img").count(), 0);
    assert.doesNotMatch(await phone.locator("main").innerText(), /Istanbul/);
    await host.getByText("Reveal answers").click();
    await host.getByText("1 correct · 0 wrong · 0 skipped").waitFor();
  },
);
