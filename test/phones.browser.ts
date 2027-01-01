import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type Locator,
  type Page,
} from "playwright";
import { PNG } from "pngjs";
import type { Question } from "../src/types.ts";
import { click, draft, evening, question } from "./evening.ts";
import { soundUrl, wav } from "./sound.ts";
import { spotBox } from "./photo.ts";
import "./pairing.browser.ts";
import "./hosted-shell.browser.ts";
import "./cookie-client.browser.mjs";

// Most guests bring an iPhone, and the other tests use Chrome. This one plays an
// evening with the shared screen in Chrome and the phones in the engine of
// another browser: npm run test:phones -- webkit. Playwright's WebKit is the
// engine of Safari, not an iPhone, so a real phone can still differ.
const engines = { chromium, firefox, webkit };
const name = (process.argv[2] ?? "chromium") as keyof typeof engines;

// A real photo. The tiny picture of other tests has a wrong checksum, which only
// Chrome and Firefox forgive.
const sample = new PNG({ width: 40, height: 30 });
sample.data.fill(200);
const image =
  "data:image/png;base64," + PNG.sync.write(sample).toString("base64");
const soundQuestion = {
  prompt: "Which song?",
  clip: soundUrl("wav", wav(0.5)),
};
const texts = (...all: string[]) => all.map((text) => ({ text }));
const pictures = [
  { text: "", image },
  { text: "", image },
];
const typed = (type: Question["type"], correct = "") => ({
  type,
  options: [],
  correct: correct || [],
});
const tile = (p: Page, i: number) => p.locator("button.vote-tile").nth(i);
const type = (text: string) => async (p: Page) => {
  await p.getByLabel("Your answer").fill(text);
  await click(p, "Submit");
};
const tap = (i: number) => (p: Page) => tile(p, i).tap();

// Every kind of question, how to answer it and what the phone says at the end.
const rounds: [Partial<Question>, (p: Page) => Promise<void>, RegExp][] = [
  [{ image }, tap(0), /Correct · \+1000 points/],
  [
    { type: "multi", options: texts("2", "3", "4"), correct: [0, 2] },
    async (p) => {
      for (const i of [0, 1, 2, 1]) await tile(p, i).tap();
      await click(p, "Submit");
    },
    /Correct · \+1000 points/,
  ],
  [
    { type: "boolean", options: texts("True", "False"), correct: [1] },
    tap(0),
    /Wrong · 0 points/,
  ],
  [
    { type: "picture", options: pictures, golden: true },
    tap(0),
    /Correct · \+2000 points/,
  ],
  [
    {
      type: "order",
      options: texts("First", "Second", "Third"),
      correct: [0, 1, 2],
    },
    async (p) => {
      for (const text of ["First", "Second", "Third"])
        await p.getByRole("button", { name: text }).tap();
      await click(p, "Submit");
    },
    /Correct · \+1000 points/,
  ],
  [
    { type: "favorites", options: texts("Tea", "Coffee"), correct: [] },
    async (p) => {
      for (const i of [1, 0]) await tile(p, i).tap();
      await click(p, "Submit");
    },
    /1 response/,
  ],
  [
    {
      type: "ends",
      ends: ["Beach", "Mountains"],
      options: texts("Summer", "Winter", "Rain"),
      correct: [],
    },
    async (p) => {
      // At the left end, on the grip that waits in the middle and at the right.
      for (const [name, across] of [
        ["Summer", 0.05],
        ["Winter", 0.5],
        ["Rain", 0.95],
      ] as const) {
        const slider = p.getByRole("slider", { name });
        const { width, height } = (await slider.boundingBox())!;
        await slider.tap({
          position: { x: across * width, y: height / 2 },
        });
      }
      const said = await p
        .getByRole("slider")
        .evaluateAll((all) => all.map((el) => el.ariaValueText));
      assert.deepEqual(said, [
        "0 of 10, towards Beach",
        "5 of 10, in the middle",
        "10 of 10, towards Mountains",
      ]);
      await click(p, "Submit");
    },
    /1 response/,
  ],
  [typed("text", "Malmö"), type("malmö"), /Correct · \+1000 points/],
  [typed("number", "3.5"), type("3,5"), /Correct · \+1000 points/],
  [{ type: "popular", correct: [] }, tap(1), /Most votes · \+1000 points/],
  [{ type: "poll", correct: [] }, tap(0), /1 response/],
  [typed("rating"), tap(3), /1 response/],
  [
    { type: "ratings", options: texts("Soup", "Fish", "Cake"), correct: [] },
    async (p) => {
      // Soup gets a 4 and loses it again. Fish gets a 5 and cake a 1.
      for (const i of [3, 3, 9, 10]) await tile(p, i).tap();
      assert.equal(await p.locator('[aria-pressed="true"]').count(), 2);
      await click(p, "Submit");
    },
    /1 response/,
  ],
  [typed("cloud"), type("sunny"), /1 response/],
  [
    { ...typed("cloud"), words: 3 },
    async (p) => {
      const field = p.getByRole("textbox");
      for (const word of ["sunny", "warm", "long"]) {
        await field.fill(word);
        await field.press("Enter");
        await p.getByRole("button", { name: "Remove " + word }).waitFor();
      }
      await click(p, "Submit");
    },
    /1 response/,
  ],
  [
    { ...typed("open"), named: true },
    type("A knife and a very good book 🏝️"),
    /1 response/,
  ],
  [
    soundQuestion,
    async (p) => {
      await p.getByText("Listen to the shared screen").waitFor();
      await tile(p, 0).tap();
    },
    /Correct · \+1000 points/,
  ],
  [
    { ...typed("spot"), image, correct: [2500, 5000, 1000, 10_000, 7500] },
    async (p) => {
      const photo = p.locator(spotBox);
      const { width, height } = (await photo.boundingBox())!;
      const at = (x: number, y: number) =>
        photo.tap({ position: { x: x * width, y: y * height } });
      await at(0.9, 0.9);
      await at(0.25, 0.5);
      await click(p, "Submit");
    },
    /Correct · \+1000 points/,
  ],
];

// A sound that a phone plays alone, in the engine of its own browser.
async function listenAlone(phone: Page, id: string) {
  await phone.goto(new URL("/?task=" + id, phone.url()).href);
  await click(phone, "Play sound");
  await phone.getByRole("button", { name: "Stop sound" }).waitFor();
  await phone.getByRole("button", { name: "Play sound" }).waitFor();
  assert.equal(await phone.getByText("could not play").count(), 0);
}

// A phone with the page open, and everything that goes wrong on it.
async function guest(phones: Browser, address: URL) {
  const context = await phones.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    locale: "en-US",
  });
  const phone = await context.newPage();
  phone.setDefaultTimeout(15_000);
  const errors: string[] = [];
  phone.on("pageerror", (error) => errors.push(error.message));
  await phone.goto(address.href);
  return { phone, errors };
}

const wide = (p: Page) =>
  p.evaluate(() => document.documentElement.scrollWidth > innerWidth);

// The longest name of a team, and as many teams as there can be.
async function joinTeam(tv: Page, phone: Page) {
  await tv.getByRole("combobox", { name: "Teams" }).selectOption("6");
  await phone.getByRole("button", { name: /^Hedgehogs/ }).tap();
  await phone.getByText("You are in the Hedgehogs").waitFor();
  assert.equal(await wide(phone), false, "the choice of a team is too wide");
}

async function checkPodium(phone: Page) {
  await phone.getByText("Final scores").waitFor();
  const team = phone.locator(".my-team", { hasText: "Hedgehogs" });
  assert.match(await team.innerText(), /10,000 pts\s+#1 of 1/);
  for (const [view, winner] of [
    ["Players", ".critter:not(.team-mark *)"],
    ["Teams", ".team-mark"],
  ]) {
    await phone.getByRole("button", { name: view, exact: true }).tap();
    await phone.locator(".live-podium " + winner).waitFor();
    assert.equal(await wide(phone), false, `the podium of ${view} is too wide`);
  }
}

test(`phones with ${name} play every kind of question to the podium`, async (t) => {
  const chrome = await chromium.launch({ channel: "chrome" });
  const phones = await engines[name].launch(
    name === "chromium" ? { channel: "chrome" } : {},
  );
  t.after(() => Promise.all([chrome.close(), phones.close()]));
  const questions = rounds.map(([patch], i) =>
    question({ prompt: `Question number ${i + 1}?`, seconds: 60, ...patch }),
  );
  const heading = "Round 1: Everything";
  const card = { type: "title" as const, options: [], correct: [], image };
  const quiz = draft({
    samePoints: true,
    questions: [question({ ...card, prompt: heading }), ...questions],
  });
  const alone = draft({
    id: "alone",
    title: "Alone",
    questions: [question(soundQuestion)],
  });
  const { api, host } = await evening(t, chrome, quiz, alone);
  const { page, pin } = await host("Draft");
  const { phone, errors } = await guest(
    phones,
    new URL("/?pin=" + pin, page.url()),
  );
  await click(phone, "Suggest a name");
  await phone.getByRole("radio", { name: "Frog" }).check();
  await click(phone, "Join game");
  await page.getByText("1 joined").waitFor();
  await joinTeam(page, phone);
  await click(page, "Start quiz");
  await phone.getByRole("heading", { name: heading }).waitFor();
  assert.equal(await wide(phone), false, "the title card is too wide");
  // Its photo comes from the server, on the shared screen alone.
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLImageElement>(".title-card img")?.naturalWidth,
  );
  await click(page, "Next question");
  for (const [i, [{ prompt }]] of rounds.entries()) {
    await phone.getByText(prompt ?? `Question number ${i + 1}?`).waitFor();
    // Safari drops a page that was in the background, and loads it again.
    if (i === 1) await phone.reload();
    await rounds[i][1](phone);
    const receipt: Locator = phone.locator(".receipt");
    await receipt.waitFor();
    assert.equal(await wide(phone), false, `question ${i + 1} is too wide`);
    await page.getByText("1 / 1 answered").waitFor();
    await click(page, "Reveal answers");
    await phone.locator("[data-phase=spotlight]").waitFor();
    assert.equal(await wide(phone), false, `reveal ${i + 1} is too wide`);
    await phone.locator(".live-summary", { hasText: rounds[i][2] }).waitFor();
    assert.equal(await wide(phone), false, `results ${i + 1} are too wide`);
    await click(page, i + 1 < rounds.length ? "Next question" : "Show podium");
  }
  await checkPodium(phone);
  await listenAlone(phone, (await api("assign", { id: "alone" })).id);
  assert.deepEqual(errors, []);
});
