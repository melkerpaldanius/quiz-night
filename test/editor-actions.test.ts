import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser } from "playwright";
import type { Question, Quiz } from "../src/types.ts";
import { click, draft, evening, question, wheelTo } from "./evening.ts";

// Every change to a draft that could lose or spoil someone's work, as a host
// makes it and as the server keeps it.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const choices = (...texts: string[]) => texts.map((text) => ({ text }));

async function editor(t: TestContext, ...quizzes: Quiz[]) {
  const { saved: all, open: visit } = await evening(t, browser, ...quizzes);
  const page = await visit();
  const asked: string[] = [];
  let yes = true;
  page.on("dialog", (dialog) => {
    asked.push(dialog.message());
    void (yes ? dialog.accept() : dialog.dismiss());
  });
  const say = (answer: boolean) => (yes = answer);
  const press = (name: string) => click(page, name);
  const open = async (title: string) => {
    await page.locator(".pack").filter({ hasText: title }).click();
    await press("Edit quiz");
  };
  const saved = async (id: string): Promise<Quiz | undefined> =>
    (await all()).find((q) => q.id === id);
  const save = async (id = "a") => {
    await press("Save quiz");
    await page.getByRole("heading", { name: "My quizzes" }).waitFor();
    return (await saved(id))!;
  };
  return { page, press, open, save, saved, asked, say };
}

test("removing an answer keeps the right one right", async (t) => {
  const options = choices("Rome", "Paris", "London", "Oslo");
  const { page, press, open, save } = await editor(
    t,
    draft({
      questions: [
        question({ options, correct: [2] }),
        question({ type: "multi", options, correct: [0, 3] }),
        question({ type: "order", options, correct: [3, 1, 0, 2] }),
      ],
    }),
  );
  await open("Draft");
  await press("Remove answer 1");
  await page.getByRole("button", { name: /^2\. / }).click();
  await press("Remove answer 2");
  await page.getByRole("button", { name: /^3\. / }).click();
  await press("Remove answer 1");
  const { questions } = await save();
  const right = ({ options, correct }: Question) =>
    (correct as number[]).map((i) => options[i].text);
  assert.deepEqual(questions.map(right), [
    ["London"],
    ["Rome", "Oslo"],
    ["Oslo", "Paris", "London"],
  ]);
});

test("an ordering gets a position for every new answer, and two of them can swap", async (t) => {
  const options = choices("One", "Two");
  const { page, press, open, save } = await editor(
    t,
    draft({
      questions: [question({ type: "order", options, correct: [0, 1] })],
    }),
  );
  await open("Draft");
  for (const [i, text] of ["Three", "Four", "Five", "Six"].entries()) {
    await press("Add answer");
    await page.getByLabel(`Answer ${i + 3}`, { exact: true }).fill(text);
  }
  const position = (n: number) =>
    page.getByLabel("Position of answer " + n, { exact: true });
  assert.equal(await position(6).inputValue(), "5");
  const add = page.getByRole("button", { name: "Add answer" });
  assert.equal(await add.count(), 0, "six answers are the most");
  await position(1).selectOption({ label: "6" });
  const [{ options: kept, correct }] = (await save()).questions;
  assert.deepEqual(
    (correct as number[]).map((i) => kept[i].text),
    ["Six", "Two", "Three", "Four", "Five", "One"],
  );
});

test("questions move up and down, and only the chosen one is deleted", async (t) => {
  const questions = ["A", "B", "C", "D"].map((prompt) => question({ prompt }));
  const { page, press, open, save } = await editor(t, draft({ questions }));
  await open("Draft");
  const go = (n: number) =>
    page.getByRole("button", { name: new RegExp(`^${n}\\. `) }).click();
  await go(2);
  await press("Move up");
  await go(3);
  await press("Move down");
  // B A D C, and the editor follows the question that moved.
  await press("Delete question");
  assert.deepEqual(
    (await save()).questions.map(({ prompt }) => prompt),
    ["B", "A", "D"],
  );
});

test("nothing throws a draft away without asking", async (t) => {
  const { page, press, open, saved, asked, say } = await editor(t, draft());
  const title = page.getByLabel("Quiz title");
  await open("Draft");
  await press("Cancel");
  assert.deepEqual(asked, [], "nothing had changed");
  await press("Edit quiz");
  await title.fill("Work of an hour");
  say(false);
  await press("Cancel");
  assert.equal(await title.inputValue(), "Work of an hour");
  const file = JSON.stringify(draft({ title: "Imported" }));
  const choose = () =>
    page.getByLabel("Import quiz", { exact: true }).setInputFiles({
      name: "quiz.json",
      mimeType: "application/json",
      buffer: Buffer.from(file),
    });
  await choose();
  await page.waitForFunction(
    () => !document.querySelector("fieldset:disabled"),
  );
  assert.equal(await title.inputValue(), "Work of an hour");
  say(true);
  await choose();
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLInputElement>(".qe-title")!.value ===
      "Imported",
  );
  await press("Cancel");
  await page.getByRole("heading", { name: "My quizzes" }).waitFor();
  assert.deepEqual(asked, [
    "Discard your changes?",
    "Replace this draft with the imported quiz?",
    "Replace this draft with the imported quiz?",
    "Discard your changes?",
  ]);
  assert.equal((await saved("a"))!.title, "Draft");
});

test("music is on when its box is ticked, and a quiz stops at 100 questions", async (t) => {
  const questions = Array.from({ length: 99 }, () => question());
  const { page, press, open, save } = await editor(t, draft({ questions }));
  await open("Draft");
  await page.getByLabel("Music").check();
  await press("Paste quiz");
  const two = "One?\n* A\nB\n\nTwo?\n* A\nB";
  await page.getByLabel("Paste questions").fill(two);
  await press("Insert questions");
  await page.getByText(/100 questions/).waitFor();
  await page.getByLabel("Paste questions").fill("One?\n* A\nB");
  await press("Insert questions");
  // The last of a hundred can still be reached.
  await page.getByRole("button", { name: /^1\. / }).click();
  const last = page.getByRole("button", { name: /^100\. / });
  const list = page.getByRole("navigation", { name: "Questions" });
  await wheelTo(page, list, last);
  await last.click();
  const quiz = await save();
  assert.equal(quiz.music, true);
  assert.equal(quiz.questions.length, 100);
});

test("the picker adds what is ticked now, also to a quiz that is still empty", async (t) => {
  const named = (id: string, title: string, ...prompts: string[]) =>
    draft({
      id,
      title,
      questions: prompts.map((prompt) => question({ prompt })),
    });
  const { page, press, save } = await editor(
    t,
    named("a", "Cities", "Rome?", "Oslo?", "Paris?"),
    named("b", "Animals", "Owl?", "Fox?"),
  );
  await press("Create quiz");
  await page.getByLabel("Quiz title").fill("New");
  await press("Add from another quiz");
  const from = page.getByLabel("Quiz to add from");
  const tick = (name: string) => page.getByLabel(new RegExp("^" + name));
  await from.selectOption({ label: "Cities" });
  await tick("Rome").check();
  await tick("Oslo").check();
  await tick("Rome").uncheck();
  await from.selectOption({ label: "Animals" });
  assert.equal(
    await page
      .getByRole("button", { name: "Add question to quiz" })
      .isEnabled(),
    false,
    "the ticks belonged to the other quiz",
  );
  await tick("Fox").check();
  await press("Add question to quiz");
  assert.equal(
    await page.getByLabel("Question", { exact: true }).inputValue(),
    "Fox?",
  );
  await press("Save quiz");
  await page.getByRole("heading", { name: "New" }).waitFor();
  await page.getByText("1 question", { exact: true }).first().waitFor();
});

test("only the open question is highlighted in the list", async (t) => {
  const { page, open } = await editor(
    t,
    draft({
      questions: [
        question({ prompt: "First" }),
        question({ prompt: "Second" }),
      ],
    }),
  );
  await open("Draft");
  const list = page.getByRole("navigation", { name: "Questions" });
  const selected = list.locator('button[aria-current="true"]');
  await selected.filter({ hasText: "1. First" }).waitFor();
  assert.deepEqual(await selected.allTextContents(), ["1. First"]);
  await list.getByRole("button", { name: "2. Second" }).click();
  await selected.filter({ hasText: "2. Second" }).waitFor();
  assert.deepEqual(await selected.allTextContents(), ["2. Second"]);
});
