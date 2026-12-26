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
  const { saved, open: visit } = await evening(t, browser, ...quizzes);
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
    return (await saved()).find((quiz) => quiz.title === title)!;
  }
  return { page, open, save, saved };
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

test("a host lets each player send up to three words, or one as before", async (t) => {
  const cloud = question({ type: "cloud", options: [], correct: [] });
  const { page, open, save } = await editor(t, draft({ questions: [cloud] }));
  await open("Draft");
  const words = page.getByLabel("Words per player");
  assert.equal(await words.inputValue(), "1");
  await words.selectOption("Up to three words per player");
  assert.deepEqual((await save("Draft")).questions, [{ ...cloud, words: 3 }]);
  await open("Draft");
  assert.equal(await words.inputValue(), "3");
  await page.getByLabel("Question type").selectOption("rating");
  assert.equal(await words.count(), 0);
  await page.getByLabel("Question type").selectOption("cloud");
  assert.equal(await words.inputValue(), "1");
  await words.selectOption("2");
  await words.selectOption("One word per player");
  assert.deepEqual((await save("Draft")).questions, [cloud]);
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
  const music = page.getByLabel("Music", { exact: true });
  const tune = page.getByLabel("Tune", { exact: true });
  assert.equal(await tune.count(), 0, "nothing to choose without music");
  await music.check();
  assert.equal(await tune.inputValue(), "owl");
  await tune.selectOption("Moonlight");
  const chosen = {
    ...quiz,
    music: true,
    tune: "moon",
    samePoints: true,
    secret: true,
  };
  assert.deepEqual(await save("Draft"), chosen);
  await open("Draft");
  assert.equal(await points.inputValue(), "same");
  assert.equal(await standings.inputValue(), "secret");
  assert.equal(await tune.inputValue(), "moon");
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
  assert.equal(await music.isChecked(), false);
  assert.deepEqual(await save("Imported"), { ...quiz, title: "Imported" });
});

test("a host can listen to a tune, stop it and hear another one", async (t) => {
  const { page, open } = await editor(t, draft({ music: true }));
  await page.evaluate(() => {
    const heard: number[] = ((window as any).heard = []);
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when?: number) {
      heard.push(this.frequency.value);
      return start.call(this, when);
    };
  });
  const heard = (first: number) =>
    page.waitForFunction((n) => (window as any).heard[0] === n, first);
  const silent = () =>
    page.evaluate(() => {
      (window as any).heard.length = 0;
    });
  await open("Draft");
  await click(page, "Listen");
  await heard(262);
  await page.getByLabel("Tune", { exact: true }).selectOption("Moonlight");
  await page.getByRole("button", { name: "Listen" }).waitFor();
  await silent();
  await click(page, "Listen");
  await heard(220);
  await click(page, "Stop");
  await page.getByRole("button", { name: "Listen" }).waitFor();
  await silent();
  await click(page, "Listen");
  await heard(220);
  // The keyboard stays where it is while someone goes through the tunes.
  const tune = page.getByLabel("Tune", { exact: true });
  await tune.focus();
  await tune.press("ArrowDown");
  assert.equal(await tune.inputValue(), "firefly");
  assert.ok(await tune.evaluate((el) => el === document.activeElement));
  await page.getByRole("button", { name: "Listen" }).waitFor();
  await silent();
  await click(page, "Listen");
  await heard(523);
  // It ends by itself after one round of the tune.
  await page.getByRole("button", { name: "Listen" }).waitFor();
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
  await page.getByText(/^Row 3 needs two to six answers/).waitFor();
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

const pixel = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

test("a host adds two questions with photos from another quiz and keeps unsaved work", async (t) => {
  const image = pixel;
  const meme = { image, text: "Ha", motion: "pop" as const };
  const source = draft({
    id: "b",
    title: "Source",
    questions: [
      question({ prompt: "First", image, seconds: 45, meme }),
      question({ prompt: "Second" }),
      question({
        prompt: "Third",
        options: [{ text: "A", image }, { text: "B" }],
      }),
    ],
  });
  const quiz = draft({
    questions: [question({ prompt: "One" }), question({ prompt: "Two" })],
  });
  const { page, open, save, saved } = await editor(t, source, quiz);
  await open("Draft");
  await page.getByLabel("Question", { exact: true }).fill("One, edited");
  await click(page, "Add from another quiz");
  const picker = page.getByLabel("Quiz to add from");
  const titles = await picker.locator("option").allInnerTexts();
  assert.ok(titles.includes("Source") && !titles.includes("Draft"));
  await picker.selectOption("Source");
  assert.ok(
    await page
      .getByRole("button", { name: "Add question to quiz" })
      .isDisabled(),
  );
  // The order of the source counts, not the order of the ticks.
  await page.getByLabel("Third").check();
  await page.getByLabel("First").check();
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  await click(page, "Add 2 questions");
  assert.equal(await picker.count(), 0);
  assert.equal(
    await page.getByLabel("Question", { exact: true }).inputValue(),
    "First",
  );
  const { questions } = await save("Draft");
  assert.deepEqual(questions, [
    { ...quiz.questions[0], prompt: "One, edited" },
    source.questions[0],
    source.questions[2],
    quiz.questions[1],
  ]);
  await open("Draft");
  await page.getByRole("button", { name: "2. First" }).click();
  await page.getByRole("img", { name: "Question photo" }).waitFor();
  assert.deepEqual(
    (await saved()).find(({ id }) => id === "b"),
    source,
  );
});

test("questions that do not fit are refused together, and the draft stays", async (t) => {
  const questions = Array.from({ length: 99 }, () => question());
  const { page, open, save } = await editor(t, draft({ questions }));
  await open("Draft");
  await click(page, "Add from another quiz");
  await page.locator(".qe-picks input").nth(0).check();
  await page.locator(".qe-picks input").nth(1).check();
  await click(page, "Add 2 questions");
  await page.getByText("A quiz can have up to 100 questions.").waitFor();
  assert.equal((await save("Draft")).questions.length, 99);
});

test("the hint for a golden contest promises what it gives", async (t) => {
  const { open } = await evening(t, browser, draft());
  const page = await open();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Edit quiz");
  const type = page.getByLabel("Question type");
  await type.selectOption("popular");
  await page.getByText("the most votes earns 1,000 points").waitFor();
  await page.getByLabel("Golden question").check();
  await page.getByText("the most votes earns 2,000 points").waitFor();
  await type.selectOption("number");
  await page.getByLabel("Who earns points").selectOption("Closest wins");
  await page.getByText("Whoever is nearest earns 2,000 points").waitFor();
});

test("the arrow keys can pass every type without wiping the answers", async (t) => {
  const { open } = await evening(t, browser, draft());
  const page = await open();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Edit quiz");
  const type = page.getByLabel("Question type");
  const answer = page.getByLabel("Answer 1", { exact: true });
  for (const kind of ["multi", "boolean", "picture", "text", "single"])
    await type.selectOption(kind);
  assert.equal(await answer.inputValue(), "This");
  // A copy is another question, and has no past of its own.
  await click(page, "Duplicate question");
  await type.selectOption("text");
  await click(page, "Duplicate question");
  await type.selectOption("single");
  assert.equal(await answer.inputValue(), "");
});

test("a reload asks first when it would lose a draft", async (t) => {
  const { open } = await evening(t, browser, draft());
  const page = await open();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Edit quiz");
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void dialog.accept();
  });
  // The page reloads itself. The browser can miss that the page wants to ask
  // when it is told to reload within milliseconds of the first change.
  const reload = () =>
    page.evaluate(() => void setTimeout(() => location.reload()));
  await page.getByLabel("Quiz title").fill("Work of an hour");
  await reload();
  await page.getByRole("heading", { name: "My quizzes" }).waitFor();
  assert.deepEqual(asked, ["beforeunload"]);
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Edit quiz");
  await page.getByLabel("Quiz title").click();
  await reload();
  await page.getByRole("heading", { name: "My quizzes" }).waitFor();
  assert.deepEqual(asked, ["beforeunload"], "nothing to lose");
});

test("a host decides whether names stand beside open answers", async (t) => {
  const { page, open, save } = await editor(t, draft());
  await open("Draft");
  await page.getByLabel("Question type").selectOption("Open answers");
  const names = page.getByLabel("Show names beside the answers");
  assert.equal(await names.isChecked(), false);
  await page.getByText(/up to 180 characters/).waitFor();
  await names.check();
  const [named] = (await save("Draft")).questions;
  assert.equal(named.type, "open");
  assert.equal(named.named, true);
  await open("Draft");
  assert.ok(await names.isChecked());
  await page.getByLabel("Question type").selectOption("Word cloud");
  assert.equal(await names.count(), 0);
  const [cloud] = (await save("Draft")).questions;
  assert.ok(!("named" in cloud));
});
