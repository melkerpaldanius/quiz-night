import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser } from "playwright";
import type { Quiz } from "../src/types.ts";
import { click, draft, evening, question } from "./evening.ts";

// The editor's settings on a phone-sized screen, saved on the real server.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

async function editor(t: TestContext, ...quizzes: Quiz[]) {
  const { api, open: visit } = await evening(t, browser, ...quizzes);
  const page = await visit();
  async function open(title: string) {
    await page.locator(".pack").filter({ hasText: title }).click();
    await click(page, "Edit quiz");
  }
  // What the server keeps, and proof that the editor fits the phone.
  async function save(title: string): Promise<Quiz> {
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
    await click(page, "Save quiz");
    await page.getByRole("heading", { name: "My quizzes" }).waitFor();
    const { quizzes } = await api("library");
    return quizzes.find((quiz: Quiz) => quiz.title === title);
  }
  return { page, open, save, api };
}

test("a host adds other spellings, sees them again and is told when there are too many", async (t) => {
  const text = question({ type: "text", options: [], correct: "Stockholm" });
  const { page, open, save } = await editor(t, draft({ questions: [text] }));
  await open("Draft");
  const field = page.getByLabel("Also accept");
  await field.fill(
    Array.from({ length: 11 }, (_, i) => "Name " + i).join("\n"),
  );
  await click(page, "Save quiz");
  await page
    .getByText("Question 1 · Accept up to 10 other spellings.")
    .waitFor();
  assert.equal(await field.getAttribute("aria-invalid"), "true");
  await field.fill("Sthlm\n\nTukholma\n");
  assert.deepEqual((await save("Draft")).questions, [
    { ...text, accept: ["Sthlm", "Tukholma"] },
  ]);
  await open("Draft");
  assert.equal(await field.inputValue(), "Sthlm\nTukholma");
  await page.getByLabel("Question type").selectOption("number");
  assert.equal(await field.count(), 0);
});

test("a host lets the closest number win, and an absurd answer is refused", async (t) => {
  const number = question({ type: "number", options: [], correct: "1665" });
  const { page, open, save } = await editor(t, draft({ questions: [number] }));
  await open("Draft");
  const rule = page.getByLabel("Who earns points");
  assert.equal(await rule.inputValue(), "exact");
  await rule.selectOption("Closest wins");
  await page.getByText(/Whoever is nearest earns 1,000 points/).waitFor();
  await page.getByLabel("Correct answer").fill("1e999999");
  await click(page, "Save quiz");
  await page.getByText(/Question 1 · Enter a number/).waitFor();
  await page.getByLabel("Correct answer").fill("1665");
  assert.deepEqual((await save("Draft")).questions, [
    { ...number, closest: true },
  ]);
  await open("Draft");
  assert.equal(await rule.inputValue(), "closest");
  await rule.selectOption("Exact number");
  assert.deepEqual((await save("Draft")).questions, [number]);
});

test("a host chooses the rules of a quiz, and an import brings its own", async (t) => {
  const quiz = draft();
  const { page, open, save } = await editor(t, quiz);
  await open("Draft");
  const points = page.getByLabel("Points", { exact: true });
  assert.equal(await points.inputValue(), "speed");
  await points.selectOption("Same points for everyone");
  const standings = page.getByLabel("Standings", { exact: true });
  await standings.selectOption("Standings secret until the podium");
  const chosen = { ...quiz, samePoints: true, secret: true };
  assert.deepEqual(await save("Draft"), chosen);
  await open("Draft");
  assert.equal(await points.inputValue(), "same");
  assert.equal(await standings.inputValue(), "secret");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByLabel("Import quiz", { exact: true }).setInputFiles({
    name: "quiz.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...quiz, title: "Imported" })),
  });
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLInputElement>(".qe-title")!.value ===
      "Imported",
  );
  assert.equal(await points.inputValue(), "speed");
  assert.equal(await standings.inputValue(), "open");
  assert.deepEqual(await save("Imported"), { ...quiz, title: "Imported" });
});

test("a host makes a question golden, except one without points", async (t) => {
  const { page, open, save } = await editor(t, draft());
  await open("Draft");
  const golden = page.getByLabel("Golden question");
  await golden.check();
  assert.deepEqual((await save("Draft")).questions, [
    question({ golden: true }),
  ]);
  await open("Draft");
  assert.equal(await golden.isChecked(), true);
  await page.getByLabel("Question type").selectOption("poll");
  assert.equal(await golden.count(), 0);
  await page.getByLabel("Question type").selectOption("popular");
  assert.equal(await golden.isChecked(), false);
});

test("settings of one question type do not come back after a detour to another", async (t) => {
  const text = question({
    type: "text",
    options: [],
    correct: "Stockholm",
    accept: ["Sthlm"],
  });
  const { page, open } = await editor(t, draft({ questions: [text] }));
  await open("Draft");
  const type = page.getByLabel("Question type");
  await type.selectOption("number");
  await page.getByLabel("Who earns points").selectOption("Closest wins");
  await type.selectOption("text");
  assert.equal(await page.getByLabel("Also accept").inputValue(), "");
  await type.selectOption("number");
  const rule = page.getByLabel("Who earns points");
  assert.equal(await rule.inputValue(), "exact");
});

test("a host pastes rows from a spreadsheet and is told which row to fix", async (t) => {
  const { page, open, save } = await editor(t, draft());
  await open("Draft");
  await click(page, "Paste quiz");
  const field = page.getByLabel("Paste questions");
  const rows = "Capital of France?\t* Paris\tLondon\nEven?\t*2\t3\t";
  await field.fill(rows + "\nWhy?\t*A");
  await click(page, "Insert questions");
  await page.getByText(/^Row 3 needs two to four answers/).waitFor();
  await field.fill(rows + "*4");
  await click(page, "Insert questions");
  const { questions } = await save("Draft");
  assert.deepEqual(
    questions.map(({ type, prompt, correct }) => [type, prompt, correct]),
    [
      ["single", "Which one?", [0]],
      ["single", "Capital of France?", [0]],
      ["multi", "Even?", [0, 2]],
    ],
  );
});
