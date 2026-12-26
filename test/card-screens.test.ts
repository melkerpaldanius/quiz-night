import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser } from "playwright";
import { blank } from "../src/quiz.ts";
import type { Question, State } from "../src/types.ts";
import { click, draft, evening, question } from "./evening.ts";
import { setup } from "./stage.ts";

// Title cards on the shared screen, on phones, in the editor and in the library.

let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const card = (prompt: string, patch: Partial<Question> = {}): Question => ({
  ...blank("title"),
  prompt,
  ...patch,
});
// The third card of the evening, after two of eight questions.
const music = {
  question: card("Round 2: Music", {
    text: "Back at 21.15.\nSnacks are in the kitchen.",
    image,
  }),
  index: 4,
  cards: 3,
  total: 8,
  deadline: 0,
};

async function stage(t: TestContext) {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  const show = (phase: State["phase"], patch: object = {}, host = true) =>
    p.evaluate(
      ([phase, patch, host]) => (window as any).tv(phase, patch, host),
      [phase, patch, host] as const,
    );
  const last = () => p.evaluate("window.calls.at(-1)");
  const button = (name: string) => p.getByRole("button", { name, exact: true });
  return { p, show, last, button };
}

test("a card has the shared screen to itself and sends the phones there", async (t) => {
  const { p, show, last, button } = await stage(t);
  await show("card", music);
  await p.getByRole("heading", { name: "Round 2: Music" }).waitFor();
  assert.equal(
    await p.locator(".title-card p").innerText(),
    music.question.text,
    "every line of the text has its own line",
  );
  assert.equal(await p.locator(".title-card img").count(), 1);
  assert.equal(await p.getByText("/ 8").count(), 0, "a card has no number");
  await button("Next question").click();
  assert.deepEqual(await last(), {
    event: "next",
    params: { pin: "123456", index: 4, phase: "card" },
  });
  await show("card", { ...music, me: { name: "Mimi", score: 100 } }, false);
  await p.getByRole("heading", { name: "Round 2: Music" }).waitFor();
  await p.getByText("Look up at the shared screen.").waitFor();
  assert.equal(await p.getByText("Snacks").count(), 0);
  assert.equal(await p.locator("img").count(), 0);
  // A break is when people compare their scores.
  assert.match(await p.locator("header").innerText(), /100 pts\s*#1 of 8/);
});

test("a long card with a photo fits, and the next step stays in view", async (t) => {
  const { p, show, button } = await stage(t);
  const long = (n: number) => "Bring your glass ".repeat(20).slice(0, n).trim();
  const tall =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1800"><rect width="900" height="1800"/></svg>',
    );
  const question = card(long(300), { text: long(300), image: tall });
  for (const [width, height] of [
    [1920, 1080],
    [1280, 720],
    [800, 600],
    [375, 667],
  ]) {
    await p.setViewportSize({ width, height });
    await show("card", { ...music, question });
    await p.waitForFunction(
      () =>
        document.querySelector<HTMLImageElement>(".title-card img")!.complete,
    );
    const wide = await p.evaluate(() => document.body.scrollWidth);
    assert.equal(wide, width, "sideways scrolling at " + width);
    if (width < 1280) continue;
    const words = (await p.locator(".title-card").boundingBox())!;
    const next = (await button("Next question").boundingBox())!;
    assert.ok(words.y >= 0 && words.y + words.height <= next.y, "at " + width);
    assert.ok(next.y + next.height <= height, "out of view at " + width);
  }
});

test("the screens count questions only, and say what comes next", async (t) => {
  const { p, show, button } = await stage(t);
  const results = { results: [], participants: 8, total: 3 };
  const steps: [State["phase"], object, string][] = [
    ["results", { index: 1, cards: 1 }, "Next question"],
    ["results", { index: 2, cards: 1, cardNext: true }, "Show title card"],
    ["card", { index: 3, cards: 2, cardNext: true }, "Show title card"],
    ["card", { index: 4, cards: 3 }, "Next question"],
    ["results", { index: 5, cards: 3, cardNext: true }, "Show title card"],
    ["card", { index: 6, cards: 4 }, "Show podium"],
    ["results", { index: 5, cards: 3 }, "Show podium"],
  ];
  for (const [phase, place, label] of steps) {
    const { question } = music;
    const patch = {
      ...results,
      ...place,
      ...(phase === "card" && { question }),
    };
    await show(phase, patch);
    const main = p.locator("footer button").last();
    assert.equal(await main.innerText(), label, JSON.stringify(place));
  }
  await show("question", { index: 5, cards: 2, total: 8 });
  await p.locator("header").getByText("4 / 8", { exact: true }).waitFor();
  await show("golden", { index: 5, cards: 2, total: 8 });
  await p.getByText("Question 4 of 8").waitFor();
  const auto = { auto: 5, deadline: Date.now() + 5_000 };
  await show("results", { ...results, ...auto, cardNext: true });
  await p.getByText(/Title card in \d+ s/).waitFor();
  await show("card", { ...music, auto: 5 });
  await p.getByText("Stays up until you go on").waitFor();
  assert.equal(await button("Pause").count(), 0);
});

test("a host can end the evening with a podium during a break", async (t) => {
  const { p, show, last, button } = await stage(t);
  await show("card", music);
  await button("End game").click();
  await p.locator("dialog").getByText("Show podium").click();
  assert.deepEqual(await last(), {
    event: "podium",
    params: { pin: "123456", index: 4, phase: "card" },
  });
  // Before the first question there is no score to show.
  await show("card", { ...music, index: 0, cards: 1 });
  p.once("dialog", (dialog) => {
    assert.equal(dialog.message(), "Close the game for everyone?");
    void dialog.accept();
  });
  await button("End game").click();
  assert.equal(((await last()) as { event: string }).event, "end");
});

test("the editor adds a card after the open question, and shows only what it uses", async (t) => {
  const questions = ["A", "B"].map((prompt) => question({ prompt }));
  const { saved, open } = await evening(t, browser, draft({ questions }));
  const page = await open("/", 1280);
  const press = (name: string) => click(page, name);
  const list = page.getByRole("navigation", { name: "Questions" });
  const names = () => list.getByRole("button").allInnerTexts();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await press("Edit quiz");
  await press("Add title card");
  assert.deepEqual(await names(), ["1. A", "Title card", "2. B"]);
  const panel = page.locator(".qe-work .qe-panel");
  for (const label of ["Seconds", "Golden question", "Answer 1", "Question"])
    assert.equal(await panel.getByLabel(label, { exact: true }).count(), 0);
  assert.equal(await panel.getByText(/meme|Apply to all/).count(), 0);

  await press("Save quiz");
  await page.getByText("Title card 1 · Enter a heading.").waitFor();
  const heading = panel.getByLabel("Heading", { exact: true });
  assert.equal(await heading.getAttribute("aria-invalid"), "true");
  await heading.fill("Break");
  await panel.getByLabel("Text", { exact: true }).fill("Back soon");
  assert.deepEqual(await names(), ["1. A", "Break", "2. B"]);
  await press("Move up");
  await press("Duplicate title card");
  await press("Delete title card");
  assert.deepEqual(await names(), ["Break", "1. A", "2. B"]);
  await list.getByRole("button", { name: "2. B" }).click();
  await panel.getByText("Question 2 of 2").waitFor();
  page.once("dialog", (dialog) => {
    assert.equal(dialog.message(), "Set all 2 questions to 45 seconds?");
    void dialog.accept();
  });
  await panel.getByLabel("Seconds").fill("45");
  await press("Apply to all");
  await press("Save quiz");
  // In the list and on the cover.
  await page.getByText("2 questions", { exact: true }).nth(1).waitFor();
  const kept = (await saved()).find(({ id }) => id === "a")!;
  assert.deepEqual(kept.questions, [
    card("Break", { text: "Back soon" }),
    ...questions.map((q) => ({ ...q, seconds: 45 })),
  ]);
});

test("a question can turn into a card in the editor, and back", async (t) => {
  const { open } = await evening(t, browser, draft());
  const page = await open();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Edit quiz");
  const type = page.getByLabel("Question type");
  await type.selectOption({ label: "Title card" });
  assert.equal(
    await page.getByLabel("Heading", { exact: true }).inputValue(),
    "Which one?",
  );
  await type.selectOption({ label: "Single choice" });
  assert.equal(
    await page.getByLabel("Answer 1", { exact: true }).inputValue(),
    "This",
  );
});

test("practice, flashcards and assignments go straight to the questions", async (t) => {
  const quiz = draft({ questions: [card("Food"), question(), card("Thanks")] });
  const only = draft({ id: "b", title: "Only", questions: [card("Food")] });
  const { open } = await evening(t, browser, quiz, only);
  const page = await open();
  const press = (name: string) => click(page, name);
  const pick = (title: string) =>
    page.locator(".pack").filter({ hasText: title }).click();
  await pick("Draft");
  await press("Practice");
  await page.getByText("1 / 1", { exact: true }).waitFor();
  await page.getByRole("heading", { name: "Which one?" }).waitFor();
  await page.locator(".vote-tile").first().click();
  await press("Finish");
  await page.getByText("1000 points").waitFor();
  await press("Library");
  await press("Flashcards");
  await page.getByRole("heading", { name: "Which one?" }).waitFor();
  await press("Library");
  await press("Assign");
  const link = await page.locator(".network div").innerText();
  const phone = await open("/" + new URL(link).search);
  await phone.getByRole("heading", { name: "Which one?" }).waitFor();
  await phone.locator(".vote-tile").first().click();
  await phone.getByLabel("Your name").fill("Alex");
  await click(phone, "Submit assignment");
  await phone.getByText("1000 points").waitFor();

  await press("Library");
  await pick("Only");
  await page.getByText("0 questions", { exact: true }).nth(1).waitFor();
  const problem = page
    .getByRole("alert")
    .getByText("Add a question to this quiz first.");
  for (const name of ["Practice", "Flashcards", "Assign", "Start game"]) {
    await press(name);
    await problem.waitFor();
    // Another choice of quiz clears the message before the next try.
    await press("Library");
    await problem.waitFor({ state: "detached" });
  }
});
