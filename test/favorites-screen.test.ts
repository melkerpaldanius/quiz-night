import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import type { State } from "../src/types.ts";
import { setup } from "./stage.ts";

// How favorites in order look and what the buttons send. The rules are tested
// in favorites.test.ts and favorites-game.test.ts.
const image =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='500' height='400'%3E%3Crect width='500' height='400' fill='%23ff9955'/%3E%3C/svg%3E";
const snacks = ["Popcorn", "Crisps", "Sweets", "Pizza"];
const ask = (texts = snacks, photos = false) => ({
  type: "favorites",
  prompt: "Which snack is best?",
  options: texts.map((text) => ({ text, ...(photos && { image }) })),
  correct: [],
  seconds: 20,
});
// Pizza leads, and popcorn and sweets share the place after it.
const results = [
  { name: "Ari", answer: [3, 0, 2, 1], points: 0 },
  { name: "Bo", answer: [3, 2, 0, 1], points: 0 },
];
const round = { question: ask(), results, count: 2, participants: 3 };
const me = (name: string) => ({ me: { name, score: 0 } });

const show = (page: Page, phase: string, patch: object, host = true) =>
  page.evaluate(
    ([phase, patch, host]) => (window as any).tv(phase, patch, host),
    [phase, patch, host] as const,
  );
const rows = async (page: Page) =>
  (await page.locator(".favorites li").allInnerTexts()).map((text) =>
    text.replace(/\s+/g, " ").trim(),
  );
const decoded = (page: Page) =>
  page.evaluate(() =>
    Promise.all(Array.from(document.images, (i) => i.decode())).then(() => {}),
  );
const opinion = /correct|wrong|right|points|fastest|in a row/i;

test("a player taps every option in order, can change it and sends it once", async (t) => {
  const page = await setup(t);
  await show(page, "question", { question: ask(), ...me("Ari") }, false);
  const tile = (name: string) => page.getByRole("button", { name });
  const submit = page.getByRole("button", { name: "Submit" });
  await page.getByText("Tap your favorite first").waitFor();
  assert.equal(await submit.isDisabled(), true);
  for (const name of ["Crisps", "Pizza", "Popcorn"]) await tile(name).click();
  assert.equal(await submit.isDisabled(), true, "one option has no place yet");
  // Crisps lose the first place, and the others move up.
  await tile("Crisps").click();
  for (const name of ["Sweets", "Crisps"]) await tile(name).click();
  assert.deepEqual(await page.locator(".vote-tile b").allInnerTexts(), [
    "2",
    "4",
    "3",
    "1",
  ]);
  await submit.click();
  const sent = await page.evaluate<{ event: string; params: object }[]>(
    "window.calls.filter(({event}) => event === 'vote')",
  );
  assert.deepEqual(sent, [
    { event: "vote", params: { index: 0, answer: [3, 0, 2, 1] } },
  ]);
  const receipt = await page.locator(".receipt").innerText();
  assert.match(receipt, /Answer received/);
  assert.doesNotMatch(receipt, opinion);
  await page.getByRole("heading", { name: "Which snack is best?" }).waitFor();
  assert.equal(await page.getByText("Pizza").count(), 0);
});

test("the owl presents the favorite of the room without a verdict", async (t) => {
  const page = await setup(t);
  for (const host of [true, false]) {
    await show(page, "spotlight", { ...round, ...(!host && me("Ari")) }, host);
    const copy = await page.locator(".stage-copy").innerText();
    assert.match(copy, /^The room’s favorite\s+Pizza\s+2 responses$/i);
    assert.equal(await page.locator(".mood-neutral").count(), 1);
  }
});

test("the shared screen shows places, ties and how close it was", async (t) => {
  const page = await setup(t);
  // The bars grow into place, unless a device asks for less motion.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 720 });
  await show(page, "results", round);
  assert.deepEqual(await rows(page), [
    "#1 Pizza 1.0",
    "#2 shared Popcorn 2.5",
    "#2 shared Sweets 2.5",
    "#4 Crisps 4.0",
  ]);
  await page.getByText("Average place").waitFor();
  assert.deepEqual(
    await page
      .locator(".favorites li")
      .evaluateAll((list) =>
        list.map((row) =>
          Math.round(
            (100 * row.querySelector("i")!.getBoundingClientRect().width) /
              row.clientWidth,
          ),
        ),
      ),
    [100, 50, 50, 0],
  );
  const text = await page.locator("main").innerText();
  assert.match(text, /2 responses · 1 skipped/);
  assert.doesNotMatch(text, /Your #|correct|wrong/i);
});

test("a phone shows the player's own order beside that of the room", async (t) => {
  const page = await setup(t);
  // With secret standings, only the player's own answer has a name.
  const secret = {
    ...round,
    secret: true,
    results: [results[1], { answer: [3, 0, 2, 1], points: 0 }],
  };
  for (const state of [round, secret]) {
    await show(page, "results", { ...state, ...me("Bo") }, false);
    assert.deepEqual(await rows(page), [
      "#1 Pizza 1.0 Your #1",
      "#2 shared Popcorn 2.5 Your #3",
      "#2 shared Sweets 2.5 Your #2",
      "#4 Crisps 4.0 Your #4",
    ]);
  }
  // Someone who came late or did not finish in time.
  await show(page, "results", { ...round, ...me("Cleo") }, false);
  assert.equal((await rows(page)).length, 4);
  assert.equal(await page.getByText("Your #").count(), 0);
});

test("without votes the screens say so instead of a made-up order", async (t) => {
  const page = await setup(t);
  const empty = { ...round, results: [], count: 0 };
  await show(page, "spotlight", empty);
  await page.getByRole("heading", { name: "No votes this time" }).waitFor();
  await show(page, "results", empty);
  assert.match(
    await page.locator("main").innerText(),
    /0 responses · 3 skipped[^]*No votes this time/,
  );
  assert.equal(await page.locator(".favorites li").count(), 0);
});

const long = "in the middle of a long and very rainy summer ".repeat(3);
const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Sunday"];
const heavy = {
  photos: ask(days, true),
  words: ask(days.map((day) => (day + " " + long).slice(0, 120))),
  "a photo on top": { ...ask(days, true), image },
};
const crowd = Array.from({ length: 8 }, (_, i) => ({
  name: "P" + i,
  points: 0,
  // Everything is shared, so that every row has all of its parts.
  answer: i % 2 ? [0, 1, 2, 3, 4, 5] : [5, 4, 3, 2, 1, 0],
}));

test("six favorites fit the shared screen, before and after the vote", async (t) => {
  const page = await setup(t);
  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
  ])
    for (const [name, question] of Object.entries(heavy))
      for (const phase of ["question", "results"]) {
        await page.setViewportSize({ width, height });
        await show(page, phase, { question, results: crowd, count: 8 });
        await decoded(page);
        const where = `${name}, ${phase} on ${width} × ${height}`;
        const last = page.locator(".vote-tile, .favorites li").last();
        const box = (await last.boundingBox())!;
        const footer = (await page.locator("footer").boundingBox())!;
        assert.ok(box.y + box.height <= footer.y + 1, where + " is covered");
        const tall = await page.evaluate(() => document.body.scrollHeight);
        assert.ok(tall <= height, `${where} takes ${tall}`);
      }
});

test("six favorites fit the width of a small phone with every part in view", async (t) => {
  const page = await setup(t);
  await page.setViewportSize({ width: 320, height: 568 });
  for (const [name, question] of Object.entries(heavy))
    for (const phase of ["question", "results"]) {
      await show(
        page,
        phase,
        { question, results: crowd, count: 8, ...me("P1") },
        false,
      );
      await decoded(page);
      const where = `${name}, ${phase}`;
      assert.equal(
        await page.locator(".vote-tile, .favorites li").count(),
        6,
        where,
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        320,
        where,
      );
      const parts = page.locator(
        ".vote-tile, .favorites li :is(b, small, span, img)",
      );
      for (const box of await parts.evaluateAll((all) =>
        all.map((el) => ({
          text: el.textContent,
          cut: el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0,
          ...el.getBoundingClientRect().toJSON(),
        })),
      )) {
        assert.ok(box.left >= 0 && box.right <= 320, `${where}: ${box.text}`);
        assert.equal(box.cut, false, `${where} cuts ${box.text}`);
      }
      if (phase === "question")
        for (const tile of await page.locator(".vote-tile").all())
          assert.ok((await tile.boundingBox())!.height >= 44, where);
    }
});
