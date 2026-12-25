import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { launch } from "../src/server.ts";
import type { Question, Quiz } from "../src/types.ts";

// The editor's settings on a phone-sized screen, saved on the real server.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const click = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();

async function editor(t: TestContext, ...quizzes: Partial<Quiz>[]) {
  const server = await launch(mkdtempSync(join(tmpdir(), "quiz-editor-")), 0);
  t.after(() => server.close());
  async function api(action: string, body: object = {}) {
    const response = await fetch(server.url + "/api/" + action, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        authorization: "Bearer " + server.secret,
      },
      body: JSON.stringify(body),
    });
    assert.ok(response.ok, await response.clone().text());
    return response.json();
  }
  for (const quiz of quizzes)
    await api("save", {
      quiz: { title: "Draft", theme: "#005050", music: false, ...quiz },
    });
  const page = await browser.newPage({
    viewport: { width: 375, height: 800 },
    reducedMotion: "reduce",
  });
  t.after(() => page.close());
  page.setDefaultTimeout(8000);
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await page.goto(server.url);
  async function open(title: string) {
    await page.locator(".pack").filter({ hasText: title }).click();
    await click(page, "Edit quiz");
  }
  // What the server keeps, and proof that the editor fits the phone.
  async function save(title: string): Promise<Quiz> {
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
    await click(page, "Save quiz");
    await page.getByRole("heading", { name: "My quizzes" }).waitFor();
    assert.deepEqual(errors, []);
    const { quizzes } = await api("library");
    return quizzes.find((quiz: Quiz) => quiz.title === title);
  }
  return { page, open, save, api };
}

const question = (patch: Partial<Question> = {}): Question => ({
  type: "single",
  prompt: "Which one?",
  options: [{ text: "This" }, { text: "That" }],
  correct: [0],
  seconds: 20,
  ...patch,
});

test("a host adds other spellings, sees them again and is told when there are too many", async (t) => {
  const text = question({ type: "text", options: [], correct: "Stockholm" });
  const { page, open, save } = await editor(t, { id: "a", questions: [text] });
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
