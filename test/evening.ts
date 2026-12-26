import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Locator, Page } from "playwright";
import { launch } from "../src/server.ts";
import type { Question, Quiz } from "../src/types.ts";

export const click = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();

// Turns the wheel over a list, as a person does, until the item is in sight. A
// click alone would prove nothing, because Playwright scrolls what people cannot.
export async function wheelTo(page: Page, list: Locator, item: Locator) {
  await list.hover();
  await page.mouse.wheel(20_000, 20_000);
  await page.waitForFunction(
    ([list, item]) => {
      const a = list!.getBoundingClientRect();
      const b = item!.getBoundingClientRect();
      const right = Math.min(a.right, innerWidth);
      const bottom = Math.min(a.bottom, innerHeight);
      return (
        b.left >= Math.max(a.left, 0) - 1 &&
        b.top >= Math.max(a.top, 0) - 1 &&
        b.right <= right + 1 &&
        b.bottom <= bottom + 1
      );
    },
    [await list.elementHandle(), await item.elementHandle()] as const,
  );
}

export const question = (patch: Partial<Question> = {}): Question => ({
  type: "single",
  prompt: "Which one?",
  options: [{ text: "This" }, { text: "That" }],
  correct: [0],
  seconds: 20,
  ...patch,
});

export const draft = (patch: Partial<Quiz> = {}): Quiz => ({
  id: "a",
  title: "Draft",
  theme: "#005050",
  music: false,
  questions: [question()],
  ...patch,
});

// The real server with an empty data folder, and a browser page per person.
// Everything that the server keeps, photos included, newest first.
async function savedQuizzes(
  api: (action: string, body: object) => Promise<any>,
): Promise<Quiz[]> {
  const { quizzes }: { quizzes: { id: string }[] } = await api("library", {
    summaries: true,
  });
  const whole = await Promise.all(quizzes.map(({ id }) => api("quiz", { id })));
  return whole.map(({ quiz }) => quiz);
}

export async function evening(
  t: TestContext,
  browser: Browser,
  ...quizzes: Quiz[]
) {
  const server = await launch(mkdtempSync(join(tmpdir(), "quiz-evening-")), 0);
  const pages: Page[] = [];
  const errors: Error[] = [];
  t.after(async () => {
    await Promise.all(pages.map((page) => page.close()));
    await server.close();
    assert.deepEqual(errors, []);
  });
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
  for (const quiz of quizzes) await api("save", { quiz });
  const saved = () => savedQuizzes(api);
  async function open(path = "/", width = 375, height = 720) {
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion: "reduce",
      locale: "en-US",
    });
    pages.push(page);
    page.setDefaultTimeout(8000);
    page.on("pageerror", (error) => errors.push(error));
    await page.goto(server.url + path);
    return page;
  }
  // Opens the library on the TV and starts the quiz with this title.
  async function host(title: string, width = 1280) {
    const page = await open("/", width);
    await page.locator(".pack").filter({ hasText: title }).click();
    await click(page, "Start game");
    const text = await page.locator(".live-ticket strong").innerText();
    return { page, pin: text.replace(/\D/g, "") };
  }
  async function player(pin: string, name: string) {
    const page = await open("/?pin=" + pin);
    await page.getByLabel("Nickname").fill(name);
    await click(page, "Join game");
    return page;
  }
  return { api, saved, open, host, player };
}
