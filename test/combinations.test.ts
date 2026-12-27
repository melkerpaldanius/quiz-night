import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { click, draft, evening, question } from "./evening.ts";

// Settings that each have tests of their own, used together on real screens.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const coldest = question({
  type: "number",
  prompt: "How cold can a night on Mars be, in °C?",
  options: [],
  correct: "-73",
  closest: true,
});

async function guess(phone: Page, degrees: string) {
  await phone.getByLabel("Your answer").fill(degrees);
  await click(phone, "Change the sign");
  await click(phone, "Submit");
}

test("a secret game with teams that moves on by itself says what a golden and a closest answer gave, but no total, also after a reload", async (t) => {
  const quiz = draft({
    secret: true,
    samePoints: true,
    questions: [question({ golden: true }), coldest],
  });
  const { host, player } = await evening(t, browser, quiz);
  const { page, pin } = await host("Draft");
  const ari = await player(pin, "Ari");
  const bo = await player(pin, "Bo");
  const screens = [page, ari, bo];
  await page.getByText("2 joined").waitFor();
  await page.getByRole("combobox", { name: "Teams" }).selectOption("2");
  await ari.getByRole("button", { name: /^Foxes/ }).click();
  await bo.getByRole("button", { name: /^Owls/ }).click();
  await page
    .getByLabel("Next question")
    .selectOption("By itself after 5 seconds");
  await page.locator(".pace select:enabled").waitFor();
  await click(page, "Start quiz");
  const results = async (summary: string, ...outcomes: string[]) => {
    await ari.getByText(outcomes[0]).waitFor();
    await bo.getByText(outcomes[1]).waitFor();
    for (const screen of screens) {
      const text = await screen.locator("main").innerText();
      assert.match(text, /secret until the podium/);
      assert.ok(text.includes(summary), text);
      assert.doesNotMatch(text, /#\d|\d+ pts|Leaderboard|place|3,?000/);
    }
  };
  await ari.locator("button.vote-tile").nth(0).click();
  await bo.locator("button.vote-tile").nth(1).click();
  await results(
    "1 correct · 1 wrong · 0 skipped",
    "Correct · +2000 points",
    "Wrong · 0 points",
  );
  await guess(ari, "70");
  await ari.reload();
  await guess(bo, "10");
  await results(
    "2 responses · 0 skipped",
    "Closest · +1000 points",
    "Not closest · 0 points",
  );
  for (const screen of screens) {
    await screen.getByText("Final scores").waitFor();
    const podium = await screen.locator(".live-podium").innerText();
    assert.match(podium, /Foxes[\s\S]*3,000/);
  }
});

const composer = question({
  type: "text",
  prompt: "Who wrote the ninth symphony?",
  options: [],
  correct: "Beethoven",
  golden: true,
});

// What both players answer to each question, up to the points on their phones.
// The order is new every time, so go by what the screen asks.
function answersTo(
  page: Page,
  ari: Page,
  bo: Page,
): Record<string, () => Promise<void>> {
  return {
    [composer.prompt]: async () => {
      for (const [phone, name] of [
        [ari, "Bethoven"],
        [bo, "Mozart"],
      ] as const) {
        await phone.getByLabel("Your answer").fill(name);
        await click(phone, "Submit");
      }
      await ari.getByText("Wrong · 0 points").waitFor();
      await click(page, "bethoven ×1, count as right");
      await ari.getByText("Correct · +2000 points").waitFor();
      await bo.getByText("Wrong · 0 points").waitFor();
    },
    [coldest.prompt]: async () => {
      await guess(ari, "10");
      await guess(bo, "70,5");
      await bo.getByText("Closest · +1000 points").waitFor();
      await ari.getByText("Not closest · 0 points").waitFor();
    },
    [question().prompt]: async () => {
      for (const [phone, name] of [
        [ari, "This"],
        [bo, "That"],
      ] as const)
        await phone.locator("button.vote-tile", { hasText: name }).click();
      await ari.getByText("Correct · +1000 points").waitFor();
    },
  };
}

async function startMixedUntimed(page: Page) {
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await page.getByLabel("Mix the questions and answers").check();
  await page.getByLabel("No time limit").check();
  await click(page, "Start game");
  const ticket = await page.locator(".live-ticket strong").innerText();
  return ticket.replace(/\D/g, "");
}

// The rows of the file, without the names of the columns.
async function answerRows(page: Page) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    click(page, "Download answers (CSV)"),
  ]);
  const text = readFileSync(await file.path(), "utf8");
  return text.trim().split("\r\n").slice(1);
}

test("the answers file of a mixed game without a clock has the approved, golden and closest points", async (t) => {
  const quiz = draft({ questions: [composer, coldest, question()] });
  const { open, player } = await evening(t, browser, quiz);
  const page = await open("/", 1280);
  const pin = await startMixedUntimed(page);
  const ari = await player(pin, "Ari");
  const bo = await player(pin, "Bo");
  await page.getByText("2 joined").waitFor();
  await click(page, "Start quiz");
  const rounds = answersTo(page, ari, bo);
  for (const button of ["Next question", "Next question", "Show podium"]) {
    await page.getByText("0 / 2 answered").waitFor();
    assert.equal(await page.locator(".live-clock").count(), 0);
    await rounds[await page.locator(".live-prompt h1").innerText()]();
    await click(page, button);
  }
  await page.getByText("Final scores").waitFor();
  await click(page, "Finish");
  await click(page, "Reports");
  assert.deepEqual(
    (await answerRows(page)).sort(),
    [
      `"${composer.prompt}","Ari","Bethoven",2000,`,
      `"${composer.prompt}","Bo","Mozart",0,`,
      `"${coldest.prompt}","Ari","'-10",0,`,
      `"${coldest.prompt}","Bo","'-70.5",1000,`,
      `"Which one?","Ari","This",1000,`,
      `"Which one?","Bo","That",0,`,
    ].sort(),
  );
});
