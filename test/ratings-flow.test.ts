import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, type Browser, type Page } from "playwright";
import { click, draft, evening, question } from "./evening.ts";

// Rate several things on the real server: in the editor, in a room and alone.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const courses = ["Starter", "Main course", "Dessert"];
const dinner = question({
  type: "ratings",
  prompt: "How was the dinner?",
  options: courses.map((text) => ({ text })),
  correct: [],
  seconds: 60,
});
const graded = /correct|wrong|pts|\d points|in a row/i;
const main = (page: Page) => page.locator("main").innerText();
async function give(page: Page, ...ratings: string[]) {
  for (const name of ratings) await click(page, name);
  await click(page, "Submit");
}
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name }).waitFor();

test("the editor turns a poll into things to rate, and copies and files keep them", async (t) => {
  const poll = { ...dinner, type: "poll" as const, golden: true };
  const quiz = draft({
    questions: [{ ...poll, options: poll.options.slice(0, 2) }],
  });
  const { api, open } = await evening(t, browser, quiz);
  const page = await open();
  await page.locator(".pack").filter({ hasText: quiz.title }).click();
  await click(page, "Edit quiz");
  await page.getByLabel("Question type").selectOption("Rate several things");
  await page.getByText("can leave some out").waitFor();
  assert.equal(await page.getByLabel(/^Correct answer/).count(), 0);
  assert.equal(await page.getByLabel("Golden question").count(), 0);
  await click(page, "Add answer");
  await page.getByLabel("Answer 3", { exact: true }).fill("Dessert");
  await click(page, "Save quiz");
  await page.getByRole("button", { name: "Edit quiz" }).waitFor();
  const saved = async () => {
    const { quizzes } = await api("library", { summaries: true });
    const all = quizzes.filter((q: any) => q.title.includes(quiz.title));
    return Promise.all(
      all.map(async ({ id }: any) => (await api("quiz", { id })).quiz),
    );
  };
  assert.deepEqual((await saved())[0].questions, [dinner]);
  const download = page.waitForEvent("download");
  await click(page, "Export");
  const file = (await (await download).path())!;
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).questions, [
    dinner,
  ]);
  await click(page, "Duplicate quiz");
  await click(page, "Save quiz");
  await page.getByRole("button", { name: "Edit quiz" }).waitFor();
  await click(page, "Create quiz");
  await page.locator('input[aria-label="Import quiz"]').setInputFiles({
    name: "dinner.json",
    mimeType: "application/json",
    buffer: await readFile(file),
  });
  // The list of questions shows the imported one.
  await page.getByRole("button", { name: dinner.prompt }).waitFor();
  assert.equal(await page.getByLabel("Question type").inputValue(), "ratings");
  await click(page, "Save quiz");
  await page.getByRole("button", { name: "Edit quiz" }).waitFor();
  const all = await saved();
  assert.equal(all.length, 3);
  for (const { questions } of all) assert.deepEqual(questions, [dinner]);
});

test("the room sees the averages, and each phone its own ratings beside them", async (t) => {
  const quiz = draft({ questions: [dinner] });
  const { host, player } = await evening(t, browser, quiz);
  const { page, pin } = await host(quiz.title);
  const ari = await player(pin, "Ari");
  const bo = await player(pin, "Bo");
  await page.getByText("2 joined").waitFor();
  await click(page, "Start quiz");
  await click(ari, "Starter: 1");
  // A phone that comes back before Submit starts over.
  await ari.reload();
  await ari.getByRole("button", { name: "Starter: 1" }).waitFor();
  assert.equal(await ari.locator('[aria-pressed="true"]').count(), 0);
  assert.deepEqual(await ari.locator(".rate-name").allInnerTexts(), courses);
  await give(ari, "Starter: 3", "Main course: 4", "Dessert: 5");
  await give(bo, "Starter: 4", "Main course: 4");
  await page.getByText("2 / 2 answered").waitFor();
  await ari.reload();
  await ari.getByText("Answer received").waitFor();
  await click(page, "Reveal answers");
  for (const [phone, dessert, starter] of [
    [ari, "You 5", "You 3"],
    [bo, "", "You 4"],
  ] as [Page, string, string][]) {
    const rows = phone.locator(".ratings li");
    await rows.first().waitFor();
    assert.deepEqual(await rows.allTextContents(), [
      "Dessert5.01 vote" + dessert,
      "Main course4.0You 4",
      "Starter3.5" + starter,
    ]);
    assert.doesNotMatch(await main(phone), /correct|wrong/i);
  }
  await click(page, "Show podium");
  await click(page, "Finish");
  await click(page, "Reports");
  await page.getByText("1. How was the dinner?").click();
  const round = await page.locator("details.sheet > details").innerText();
  for (const line of [
    "2 votes · 0 skipped",
    "The room’s averages · Dessert 5.0 (1 vote) · Main course 4.0 · Starter 3.5",
    "Ari · Starter: 3, Main course: 4, Dessert: 5",
    "Bo · Starter: 4, Main course: 4",
  ])
    assert.ok(round.includes(line), `${line} is missing in ${round}`);
  assert.doesNotMatch(round, graded);
});

test("alone, ratings are received without a verdict", async (t) => {
  const quiz = draft({ questions: [dinner] });
  const { api, open } = await evening(t, browser, quiz);
  const page = await open();
  await page.locator(".pack").filter({ hasText: quiz.title }).click();
  await click(page, "Practice");
  await give(page, "Dessert: 5");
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
  await give(guest, "Starter: 2", "Dessert: 5");
  await guest
    .getByText("Answer saved for submission · Starter: 2, Dessert: 5")
    .waitFor();
  assert.doesNotMatch(await main(guest), graded);
  await click(guest, "Submit assignment");
  await heading(guest, "Submitted");
});
