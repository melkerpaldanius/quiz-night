import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser, type Page } from "playwright";
import { click, draft, evening, question } from "./evening.ts";

// Favorites in order on the real server: in the editor, in a room and alone.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const texts = ["Popcorn", "Crisps", "Sweets"];
const favorites = question({
  type: "favorites",
  prompt: "Best snack?",
  options: texts.map((text) => ({ text })),
  correct: [],
  seconds: 60,
});
const graded = /correct|wrong|pts|\d points|in a row/i;
const main = (page: Page) => page.locator("main").innerText();
const tiles = (page: Page) => page.locator(".vote-tile > span").allInnerTexts();
async function rank(page: Page, ...words: string[]) {
  for (const name of words) await page.getByRole("button", { name }).click();
  await click(page, "Submit");
}
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name }).waitFor();

test("the editor turns an ordering into favorites and keeps its answers", async (t) => {
  const ordering = question({
    type: "order",
    prompt: "Best snack?",
    options: favorites.options.slice(0, 2),
    correct: [1, 0],
    golden: true,
    seconds: 60,
  });
  const quiz = draft({ questions: [ordering] });
  const { api, open } = await evening(t, browser, quiz);
  const page = await open();
  await page.locator(".pack").filter({ hasText: quiz.title }).click();
  await click(page, "Edit quiz");
  const type = page.getByLabel("Question type");
  await type.selectOption("Favorites in order");
  await page.getByText("The room gets one combined order").waitFor();
  assert.equal(await page.getByLabel(/^Position of answer/).count(), 0);
  assert.equal(await page.getByLabel("Golden question").count(), 0);
  await click(page, "Add answer");
  await page.getByLabel("Answer 3", { exact: true }).fill(texts[2]);
  await type.selectOption("Poll");
  await type.selectOption("Favorites in order");
  await click(page, "Save quiz");
  await heading(page, "My quizzes");
  const saved = await api("quiz", { id: quiz.id });
  assert.deepEqual(saved.quiz.questions, [favorites]);
});

test("the room gets one order, and each phone shows its own beside it", async (t) => {
  const quiz = draft({ questions: [favorites] });
  const { host, player } = await evening(t, browser, quiz);
  const { page, pin } = await host(quiz.title);
  const ari = await player(pin, "Ari");
  const bo = await player(pin, "Bo");
  await page.getByText("2 joined").waitFor();
  await click(page, "Start quiz");
  await ari.getByRole("button", { name: "Crisps" }).click();
  // A phone that comes back starts over, with the same buttons as the room.
  const shown = await tiles(page);
  await ari.reload();
  await ari.locator("button.vote-tile").first().waitFor();
  assert.deepEqual(await tiles(ari), shown);
  await rank(ari, "Sweets", "Popcorn", "Crisps");
  await rank(bo, "Sweets", "Crisps", "Popcorn");
  await page.getByText("2 / 2 answered").waitFor();
  await click(page, "Reveal answers");
  const second = shown.filter((text) => text !== "Sweets");
  for (const [phone, own] of [
    [ari, ["Sweets", "Popcorn", "Crisps"]],
    [bo, ["Sweets", "Crisps", "Popcorn"]],
  ] as [Page, string[]][]) {
    const rows = phone.locator(".favorites li");
    await rows.first().waitFor();
    const mine = (text: string) => "Your #" + (own.indexOf(text) + 1);
    assert.deepEqual(await rows.allTextContents(), [
      "#1Sweets1.0Your #1",
      ...second.map((text) => `#2shared${text}2.5${mine(text)}`),
    ]);
    assert.doesNotMatch(await main(phone), /correct|wrong/i);
  }
  await click(page, "Show podium");
  await click(page, "Finish");
  await click(page, "Reports");
  await page.getByText("1. Best snack?").click();
  const round = await page.locator("details.sheet > details").innerText();
  for (const line of [
    "2 votes · 0 skipped",
    `The room’s order · 1. Sweets · 2. ${second[0]} · 2. ${second[1]}`,
    "Ari · Sweets → Popcorn → Crisps",
    "Bo · Sweets → Crisps → Popcorn",
  ])
    assert.ok(round.includes(line), `${line} is missing in ${round}`);
  assert.doesNotMatch(round, graded);
});

test("alone, an order is received without a verdict", async (t) => {
  const quiz = draft({ questions: [favorites] });
  const { api, open } = await evening(t, browser, quiz);
  const page = await open();
  await page.locator(".pack").filter({ hasText: quiz.title }).click();
  await click(page, "Practice");
  await rank(page, "Crisps", "Sweets", "Popcorn");
  await heading(page, "Open vote");
  assert.doesNotMatch(await main(page), graded);
  await click(page, "Finish");
  await heading(page, "0 points");
  await click(page, "Library");
  await click(page, "Flashcards");
  await click(page, "Show answer");
  await heading(page, "Open vote");
  const { id } = await api("assign", { id: quiz.id });
  const guest = await open("/?task=" + id);
  await guest.getByLabel("Your name").fill("Cleo");
  await rank(guest, "Crisps", "Sweets", "Popcorn");
  await guest
    .getByText("Answer saved for submission · Crisps → Sweets → Popcorn")
    .waitFor();
  assert.doesNotMatch(await main(guest), graded);
  await click(guest, "Submit assignment");
  await heading(guest, "Submitted");
});
