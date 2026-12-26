import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser, type Page } from "playwright";
import { click, draft, evening, question } from "./evening.ts";

// Between two ends on the real server: in the editor, in a room and alone.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const texts = ["Swimming", "Hiking", "Reading"];
const ends = question({
  type: "ends",
  prompt: "Where does it belong?",
  ends: ["Beach", "Mountains"],
  options: texts.map((text) => ({ text })),
  correct: [],
  seconds: 60,
});
const graded = /correct|wrong|pts|\d points|in a row/i;
const main = (page: Page) => page.locator("main").innerText();
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name }).waitFor();
async function place(page: Page, ...steps: number[]) {
  for (const [i, text] of texts.entries()) {
    const slider = page.getByRole("slider", { name: text });
    // Filling in the step that it stands on would change nothing.
    await slider.fill("4");
    await slider.fill(String(steps[i]));
  }
  await click(page, "Submit");
}
const lines = (page: Page) =>
  page
    .getByRole("img", { name: /^Average/ })
    .evaluateAll((all) => all.map((line) => line.getAttribute("aria-label")));

test("the editor turns a poll into two ends, asks for what is missing and saves it", async (t) => {
  const poll = question({
    type: "poll",
    prompt: ends.prompt,
    options: ends.options.slice(0, 2),
    correct: [],
    seconds: 60,
  });
  const quiz = draft({ questions: [poll] });
  const { api, open } = await evening(t, browser, quiz);
  const page = await open();
  const left = page.getByLabel("Left end", { exact: true });
  const right = page.getByLabel("Right end", { exact: true });
  await page.locator(".pack").filter({ hasText: quiz.title }).click();
  await click(page, "Edit quiz");
  const type = page.getByLabel("Question type");
  await type.selectOption("Between two ends");
  await page.getByText("Name two ends and one to six things.").waitFor();
  assert.equal(await page.getByLabel("Golden question").count(), 0);
  assert.equal(await page.getByLabel(/^Correct answer/).count(), 0);
  await click(page, "Save quiz");
  await page.getByText("Question 1 · Name the left end.").waitFor();
  assert.equal(
    await left.evaluate((el) => el === document.activeElement),
    true,
  );
  await left.fill("Beach" + "!".repeat(70));
  assert.equal((await left.inputValue()).length, 60);
  await left.fill("Beach");
  await click(page, "Save quiz");
  await page.getByText("Question 1 · Name the right end.").waitFor();
  await right.fill("Mountains");
  // The names come back after a look at another type.
  await type.selectOption("Text");
  await type.selectOption("Between two ends");
  assert.equal(await left.inputValue(), "Beach");
  // One thing is enough, and only the last one cannot go.
  await click(page, "Remove thing 2");
  assert.equal(await page.getByLabel(/^Remove thing/).count(), 0);
  await click(page, "Add thing");
  await click(page, "Save quiz");
  await page.getByText("Add text or a photo to thing 2.").waitFor();
  await page.getByLabel("Thing 2", { exact: true }).fill(texts[1]);
  await click(page, "Add thing");
  await page.getByLabel("Thing 3", { exact: true }).fill(texts[2]);
  await click(page, "Save quiz");
  await heading(page, "My quizzes");
  const saved = await api("quiz", { id: quiz.id });
  assert.deepEqual(saved.quiz.questions, [ends]);
});

test("the room sees where it stands, each phone its own mark, and the report who answered what", async (t) => {
  const quiz = draft({ questions: [ends] });
  const { host, player } = await evening(t, browser, quiz);
  const { page, pin } = await host(quiz.title);
  const ari = await player(pin, "Ari");
  const bo = await player(pin, "Bo");
  await page.getByText("2 joined").waitFor();
  await click(page, "Start quiz");
  await ari.getByRole("slider", { name: "Hiking" }).fill("2");
  // A phone that comes back starts over.
  await ari.reload();
  await ari.getByText("3 left to place").waitFor();
  await place(ari, 0, 9, 5);
  await place(bo, 10, 8, 5);
  await page.getByText("2 / 2 answered").waitFor();
  assert.deepEqual(await page.locator(".end-thing").allInnerTexts(), texts);
  assert.deepEqual(await lines(page), []);
  await click(page, "Reveal answers");
  const room = [
    "Average 5 of 10, in the middle. 1 mark at 0 and 1 at 10.",
    "Average 8.5 of 10, towards Mountains. 1 mark at 8 and 1 at 9.",
    "Average 5 of 10, in the middle. 2 marks at 5.",
  ];
  for (const [phone, own] of [
    [ari, [0, 9, 5]],
    [bo, [10, 8, 5]],
  ] as [Page, number[]][]) {
    await phone
      .getByRole("img", { name: /^Average/ })
      .first()
      .waitFor();
    assert.deepEqual(
      await lines(phone),
      room.map((line, i) => `${line} Yours is at ${own[i]}.`),
    );
    assert.doesNotMatch(await main(phone), /correct|wrong/i);
  }
  assert.deepEqual(await lines(page), room);
  await click(page, "Show podium");
  await click(page, "Finish");
  await click(page, "Reports");
  await page.getByText("1. Where does it belong?").click();
  const round = page.locator("details.sheet > details");
  await round.getByRole("img", { name: room[0] }).waitFor();
  assert.deepEqual(await lines(page), room);
  const text = await round.innerText();
  for (const line of [
    "2 votes · 0 skipped",
    "Ari · Swimming: 0 of 10, towards Beach · Hiking: 9 of 10, towards Mountains · Reading: 5 of 10, in the middle",
    "Bo · Swimming: 10 of 10, towards Mountains · Hiking: 8 of 10, towards Mountains · Reading: 5 of 10, in the middle",
  ])
    assert.ok(text.includes(line), `${line} is missing in ${text}`);
  assert.doesNotMatch(text, graded);
});

test("alone, a placing is received without a verdict", async (t) => {
  const quiz = draft({ questions: [ends] });
  const { api, open } = await evening(t, browser, quiz);
  const page = await open();
  await page.locator(".pack").filter({ hasText: quiz.title }).click();
  await click(page, "Practice");
  await place(page, 1, 5, 9);
  await heading(page, "Open vote");
  assert.doesNotMatch(await main(page), graded);
  await click(page, "Finish");
  await heading(page, "0 points");
  await click(page, "Library");
  await click(page, "Flashcards");
  await click(page, "Show answer");
  await heading(page, "Open vote");
  assert.doesNotMatch(await main(page), /undefined|NaN|of 10/);
  const { id } = await api("assign", { id: quiz.id });
  const guest = await open("/?task=" + id);
  await guest.getByLabel("Your name").fill("Cleo");
  await place(guest, 1, 5, 9);
  await guest
    .getByText(
      "Answer saved for submission · Swimming: 1 of 10, towards Beach · Hiking: 5 of 10, in the middle · Reading: 9 of 10, towards Mountains",
    )
    .waitFor();
  assert.doesNotMatch(await main(guest), graded);
  await click(guest, "Submit assignment");
  await heading(guest, "Submitted");
});

test("a copied question and an exported quiz keep the ends", async (t) => {
  const quiz = draft({ questions: [ends] });
  const { open } = await evening(
    t,
    browser,
    quiz,
    draft({ id: "b", title: "Other" }),
  );
  const page = await open();
  await page.locator(".pack").filter({ hasText: quiz.title }).click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    click(page, "Export"),
  ]);
  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const exported = Buffer.concat(chunks).toString("utf8");
  assert.deepEqual(JSON.parse(exported).questions, [ends]);
  await page.locator(".pack").filter({ hasText: "Other" }).click();
  await click(page, "Edit quiz");
  await click(page, "Add from another quiz");
  await page.getByRole("checkbox", { name: ends.prompt }).check();
  await click(page, "Add question to quiz");
  const left = page.getByLabel("Left end", { exact: true });
  await left.waitFor();
  assert.equal(await left.inputValue(), "Beach");
  await click(page, "Paste quiz");
  await page.getByLabel("Paste questions").fill(exported);
  // It takes the place of the draft, once the host agrees.
  page.once("dialog", (dialog) => dialog.accept());
  await click(page, "Insert questions");
  await page.getByText("Question 1 of 1").waitFor();
  assert.equal(await left.inputValue(), "Beach");
  assert.equal(
    await page.getByLabel("Thing 3", { exact: true }).inputValue(),
    "Reading",
  );
});
