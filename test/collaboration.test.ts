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
import type { Quiz } from "../src/types.ts";
import { confirmDialog } from "./dialog.ts";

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
    // On isolated runners, localhost still cannot bootstrap as the laptop.
    if (process.env.QUIZ_TEST_LOOPBACK === "1" || !addresses().length) {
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

async function savedQuiz(host: Page): Promise<Quiz> {
  const next = host.waitForEvent("download");
  await click(host, "Export");
  return JSON.parse(readFileSync(await (await next).path(), "utf8"));
}

test("duplicate quiz opens a separate draft and preserves the original after saving", async (t) => {
  const { host } = await fixture(t);
  const source = starters[0];
  await click(host, "Duplicate quiz");
  const title = host.getByLabel("Quiz title");
  assert.equal(await title.inputValue(), "Copy of " + source.title);
  await click(host, "Cancel");
  await host.getByText("My quizzes").waitFor();
  assert.equal(await host.locator(".pack").count(), starters.length);
  await click(host, "Duplicate quiz");
  await title.fill("Friday night");
  await host.getByLabel("Question", { exact: true }).fill("New prompt");
  await click(host, "Save quiz");
  await host.getByRole("heading", { name: "Friday night" }).waitFor();
  await host.reload();
  const copy = await savedQuiz(host);
  assert.notEqual(copy.id, source.id);
  assert.deepEqual(copy, {
    ...source,
    title: "Friday night",
    id: copy.id,
    questions: [
      { ...source.questions[0], prompt: "New prompt" },
      ...source.questions.slice(1),
    ],
  });
  await host.locator(".pack").filter({ hasText: source.title }).click();
  assert.deepEqual(await savedQuiz(host), source);
});

test("duplicate question selects an editable copy directly after the original on mobile", async (t) => {
  const { host } = await fixture(t);
  await host.setViewportSize({ width: 375, height: 800 });
  await click(host, "Edit quiz");
  const [first, ...rest] = starters[0].questions;
  await host.getByLabel("Seconds").fill("45");
  await click(host, "Duplicate question");
  await host.getByText("Question 2 of " + (rest.length + 2)).waitFor();
  await host.getByLabel("Answer 1", { exact: true }).fill("Changed");
  assert.equal(await host.evaluate(() => document.body.scrollWidth), 375);
  await click(host, "Save quiz");
  await host.getByText("My quizzes").waitFor();
  await host.reload();
  assert.deepEqual((await savedQuiz(host)).questions, [
    { ...first, seconds: 45 },
    {
      ...first,
      seconds: 45,
      options: [{ text: "Changed" }, ...first.options.slice(1)],
    },
    ...rest,
  ]);
});

test("apply timer to all rejects invalid times, respects cancellation and saves only the timers", async (t) => {
  const { host } = await fixture(t);
  await click(host, "Edit quiz");
  const seconds = host.getByLabel("Seconds");
  const apply = host.getByRole("button", { name: "Apply to all" });
  assert.ok(await apply.isDisabled());
  for (const invalid of ["", "4", "301", "12.5"]) {
    await seconds.fill(invalid);
    assert.ok(await apply.isDisabled());
  }
  await seconds.fill("35");
  const message = `Set all ${starters[0].questions.length} questions to 35 seconds?`;
  await confirmDialog(host, message, false, () => apply.click());
  const questions = host
    .getByRole("navigation", { name: "Questions" })
    .getByRole("button");
  await questions.nth(1).click();
  assert.equal(await seconds.inputValue(), "20");
  await questions.first().click();
  await confirmDialog(host, message, true, () => apply.click());
  assert.ok(await apply.isDisabled());
  await click(host, "Save quiz");
  await host.getByText("My quizzes").waitFor();
  await host.reload();
  assert.deepEqual(
    (await savedQuiz(host)).questions,
    starters[0].questions.map((q) => ({ ...q, seconds: 35 })),
  );
});

test("save focuses the first incomplete question, preserves later edits and saves after correction", async (t) => {
  const { host } = await fixture(t);
  await host.setViewportSize({ width: 375, height: 800 });
  let saves = 0;
  host.on("request", (r) => {
    if (r.url().endsWith("/api/save")) saves++;
  });
  await click(host, "Edit quiz");
  const nav = host
    .getByRole("navigation", { name: "Questions" })
    .getByRole("button");
  const field = (name: string) => host.getByLabel(name, { exact: true });
  await nav.nth(1).click();
  await field("Answer 2").fill("  ");
  await nav.nth(9).click();
  await field("Question").fill("");
  await nav.last().click();
  await field("Question").fill("Keep my later edit");
  await click(host, "Save quiz");
  const alert = host.getByRole("alert");
  assert.match(await alert.innerText(), /Question 2 .*answer 2/i);
  assert.equal(
    await host.locator(":focus").getAttribute("aria-label"),
    "Answer 2",
  );
  assert.equal(await field("Answer 2").getAttribute("aria-invalid"), "true");
  await field("Answer 2").fill("New choice");
  assert.equal(await alert.count(), 0);
  await click(host, "Save quiz");
  assert.match(await alert.innerText(), /Question 10/);
  assert.equal(
    await host.locator(":focus").getAttribute("aria-label"),
    "Question",
  );
  assert.equal(saves, 0);
  await field("Question").fill("Fixed prompt");
  await click(host, "Save quiz");
  await host.getByText("My quizzes").waitFor();
  await host.reload();
  const { questions } = await savedQuiz(host);
  assert.equal(saves, 1);
  assert.equal(questions[1].options[1].text, "New choice");
  assert.equal(questions[9].prompt, "Fixed prompt");
  assert.equal(questions.at(-1)?.prompt, "Keep my later edit");
});

test("save highlights the title, timer, answer key and missing picture without losing focus on retry", async (t) => {
  const { host } = await fixture(t);
  await click(host, "Edit quiz");
  const field = (name: string) => host.getByLabel(name, { exact: true });
  async function check(label: string) {
    await click(host, "Save quiz");
    await host.getByRole("alert").waitFor();
    assert.equal(
      await host.locator(":focus").getAttribute("aria-label"),
      label,
    );
  }
  await field("Quiz title").fill(" ");
  await check("Quiz title");
  await field("Quiz title").fill("My quiz");
  await field("Seconds").fill("2");
  await check("Seconds");
  await check("Seconds");
  await field("Seconds").fill("20");
  await field("Question type").selectOption("picture");
  await check("Choose Answer 1 photo");
  await field("Question type").selectOption("multi");
  await host
    .getByRole("checkbox", { name: /Correct answer/, checked: true })
    .uncheck();
  await check("Correct answer 1");
  await field("Question type").selectOption("number");
  await field("Correct answer").fill("no");
  await check("Correct answer");
});

test("a host adds a meme on a phone, is told what is missing, previews, saves and removes it", async (t) => {
  const { host } = await fixture(t);
  await host.setViewportSize({ width: 375, height: 800 });
  const photo = await host.screenshot();
  const field = (label: string) => host.getByLabel(label, { exact: true });
  await click(host, "Edit quiz");
  assert.equal(await field("Meme quote").count(), 0);
  await click(host, "Add meme");
  await field("Meme quote").fill("Told you so");
  await click(host, "Save quiz");
  await host.getByText("Question 1 · Add a photo to the meme.").waitFor();
  assert.equal(
    await host.locator(":focus").getAttribute("aria-label"),
    "Choose Meme photo",
  );
  await field("Meme photo").setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: photo,
  });
  await field("Meme movement").selectOption("Bounce around");
  const preview = host.locator(".qe-meme .meme[data-playing]");
  await preview.waitFor({ state: "attached" });
  assert.match(await preview.innerText(), /Told you so/);
  await preview.evaluate((el) => el.getAnimations()[0].finish());
  await host.waitForFunction(() => !document.querySelector(".meme"));
  await click(host, "Play preview");
  await preview.waitFor({ state: "attached" });
  assert.equal(await host.evaluate(() => document.body.scrollWidth), 375);
  await click(host, "Save quiz");
  await host.getByText("My quizzes").waitFor();
  await host.reload();
  const { meme, ...question } = (await savedQuiz(host)).questions[0];
  assert.deepEqual(question, starters[0].questions[0]);
  assert.match(meme!.image!, /^data:image\/jpeg;base64,/);
  assert.deepEqual([meme!.text, meme!.motion], ["Told you so", "bounce"]);
  await click(host, "Edit quiz");
  assert.equal(await field("Meme quote").inputValue(), "Told you so");
  await click(host, "Remove meme");
  await click(host, "Save quiz");
  await host.getByText("My quizzes").waitFor();
  await host.reload();
  assert.deepEqual(await savedQuiz(host), starters[0]);
});

test("Add meme keeps its distance from the answers above it on a phone and a laptop", async (t) => {
  const { host } = await fixture(t);
  await click(host, "Create quiz");
  const above = {
    "Single choice": host.getByRole("button", { name: "Add answer" }),
    Number: host.getByLabel("Correct answer", { exact: true }),
  };
  for (const width of [375, 1280])
    for (const [type, element] of Object.entries(above)) {
      await host.setViewportSize({ width, height: 800 });
      await host.getByLabel("Question type").selectOption(type);
      const a = (await element.boundingBox())!;
      const b = (await host
        .getByRole("button", { name: "Add meme" })
        .boundingBox())!;
      const gap = Math.max(b.x - a.x - a.width, b.y - a.y - a.height);
      assert.ok(gap >= 8, `${type} at ${width} px leaves ${gap} px`);
    }
});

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
  for (let n = starters.length + 1; n > 0; n--) {
    const title = await host.locator(".feature h2").innerText();
    await confirmDialog(host, `Delete “${title}”?`, true, () =>
      click(host, "Delete quiz"),
    );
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

test("changing question type preserves B across save and blocks an ambiguous conversion", async (t) => {
  const { host } = await fixture(t);
  await click(host, "Create quiz");
  const field = (name: string) => host.getByLabel(name, { exact: true });
  await field("Quiz title").fill("Capitals");
  await field("Question").fill("Which city is in Finland?");
  await field("Answer 1").fill("Oslo");
  await field("Answer 2").fill("Helsinki");
  await field("Correct answer 2").check();
  await field("Question type").selectOption("multi");
  assert.equal(
    await field("Correct answer 2").isChecked(),
    true,
    "B must stay selected",
  );
  assert.equal(await field("Correct answer 1").isChecked(), false);
  await click(host, "Save quiz");
  await host.getByRole("heading", { name: "Capitals" }).waitFor();
  await host.reload();
  await host.locator(".pack").filter({ hasText: "Capitals" }).click();
  const saved = (await savedQuiz(host)).questions[0];
  assert.equal(saved.type, "multi");
  assert.deepEqual(saved.correct, [1]);
  await click(host, "Edit quiz");
  await field("Correct answer 1").check();
  await field("Question type").selectOption("single");
  await click(host, "Save quiz");
  await host.getByRole("alert").waitFor();
  assert.equal(
    await field("Correct answer 1").getAttribute("aria-invalid"),
    "true",
  );
  assert.equal(await field("Correct answer 1").isChecked(), false);
  assert.equal(await field("Correct answer 2").isChecked(), false);
  await field("Correct answer 2").check();
  await click(host, "Save quiz");
  await host.getByRole("heading", { name: "Capitals" }).waitFor();
  assert.deepEqual((await savedQuiz(host)).questions[0], {
    ...saved,
    type: "single",
  });
});

test("a lost save reply and retry create just one copy without changing the source", async (t) => {
  const { host } = await fixture(t);
  const original = await savedQuiz(host);
  await click(host, "Duplicate quiz");
  await host.getByLabel("Quiz title").fill("Retry copy");
  await host.route(
    "**/api/save",
    async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.abort("failed");
    },
    { times: 1 },
  );
  await click(host, "Save quiz");
  await host.getByRole("alert").waitFor();
  await click(host, "Save quiz");
  await host.getByRole("heading", { name: "Retry copy" }).waitFor();
  await host.reload();
  await host.getByText("My quizzes").waitFor();
  assert.equal(
    await host.locator(".pack").filter({ hasText: "Retry copy" }).count(),
    1,
  );
  await host.locator(".pack").filter({ hasText: original.title }).click();
  assert.deepEqual(await savedQuiz(host), original);
});
