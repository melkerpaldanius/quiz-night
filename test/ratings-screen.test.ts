import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import type { State } from "../src/types.ts";
import { setup } from "./stage.ts";

// How several things to rate look and what the buttons send. The rules are
// tested in ratings.test.ts and ratings-game.test.ts.
const image =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='500' height='400'%3E%3Crect width='500' height='400' fill='%23ff9955'/%3E%3C/svg%3E";
const courses = ["Starter", "Main course", "Dessert", "Cheese"];
const ask = (texts = courses, photos = false) => ({
  type: "ratings",
  prompt: "How was the dinner?",
  options: texts.map((text) => ({ text, ...(photos && { image }) })),
  correct: [],
  seconds: 20,
});
// The dessert leads with one vote, and nobody rated the cheese.
const results = [
  { name: "Ari", answer: [3, 4, 5, 0], points: 0 },
  { name: "Bo", answer: [4, 4, 0, 0], points: 0 },
];
const round = { question: ask(), results, count: 2, participants: 3 };
const me = (name: string) => ({ me: { name, score: 0 } });

const show = (page: Page, phase: State["phase"], patch: object, host = true) =>
  page.evaluate(
    ([phase, patch, host]) => (window as any).tv(phase, patch, host),
    [phase, patch, host] as const,
  );
const rows = async (page: Page) =>
  (await page.locator(".ratings li").allInnerTexts()).map((text) =>
    text.replace(/\s+/g, " ").trim(),
  );
const decoded = (page: Page) =>
  page.evaluate(() =>
    Promise.all(Array.from(document.images, (i) => i.decode())).then(() => {}),
  );
const pressed = (page: Page) =>
  page
    .locator('[aria-pressed="true"]')
    .evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")));
const votes = (page: Page) =>
  page.evaluate<object[]>(
    "window.calls.filter(({event}) => event === 'vote').map(({params}) => params)",
  );

test("a player rates what they like, takes one back and sends the rest once", async (t) => {
  const page = await setup(t);
  await show(page, "question", { question: ask(), ...me("Ari") }, false);
  const mark = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const submit = mark("Submit");
  await page.getByText("Leave out what you did not try").waitFor();
  assert.equal(await page.locator(".vote-tile").count(), 20);
  assert.equal(await submit.isDisabled(), true);
  await mark("Starter: 2").click();
  assert.equal(await submit.isDisabled(), false, "one rating is enough");
  // Another number moves the mark, and the same one again takes it away.
  await mark("Starter: 4").click();
  assert.deepEqual(await pressed(page), ["Starter: 4"]);
  await mark("Starter: 4").click();
  assert.deepEqual(await pressed(page), []);
  assert.equal(await submit.isDisabled(), true, "nothing is left to send");
  await mark("Dessert: 5").click();
  await mark("Main course: 1").click();
  assert.deepEqual(await pressed(page), ["Main course: 1", "Dessert: 5"]);
  assert.deepEqual(await votes(page), [], "nothing goes in before Submit");
  await submit.click();
  assert.deepEqual(await votes(page), [{ index: 0, answer: [0, 1, 5, 0] }]);
  const receipt = await page.locator(".receipt").innerText();
  assert.match(receipt, /Answer received/);
  assert.doesNotMatch(receipt, /correct|wrong|points/i);
});

test("the keyboard reaches every number in the order of the screen and keeps its place", async (t) => {
  const page = await setup(t);
  await show(page, "question", { question: ask(), ...me("Ari") }, false);
  const focused = () =>
    page.evaluate(() => document.activeElement!.getAttribute("aria-label"));
  await page.getByRole("button", { name: "Starter: 1" }).focus();
  for (const name of ["Starter: 2", "Starter: 3", "Starter: 4", "Starter: 5"]) {
    await page.keyboard.press("Tab");
    assert.equal(await focused(), name);
  }
  await page.keyboard.press("Space");
  assert.deepEqual(await pressed(page), ["Starter: 5"]);
  assert.equal(await focused(), "Starter: 5");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.deepEqual(await pressed(page), ["Starter: 5", "Main course: 1"]);
});

test("the next question starts without the marks of the one before", async (t) => {
  const page = await setup(t);
  const two = { total: 3, ...me("Ari") };
  await show(page, "question", { question: ask(), ...two }, false);
  await page.getByRole("button", { name: "Starter: 3" }).click();
  await show(page, "question", { question: ask(), index: 1, ...two }, false);
  assert.deepEqual(await pressed(page), []);
});

test("a photo without words has a name for a screen reader", async (t) => {
  const page = await setup(t);
  const question = ask(["Soup", ""], true);
  await show(page, "question", { question, ...me("Ari") }, false);
  await page.getByRole("img", { name: "Picture B" }).waitFor();
  assert.equal(await page.getByRole("img").count(), 1, "Soup is named already");
  await page.getByRole("button", { name: "Picture B: 3" }).waitFor();
});

test("the shared screen lists the things without anything to press", async (t) => {
  const page = await setup(t);
  await show(page, "question", { question: ask() });
  const main = page.locator("main");
  for (const course of courses) await main.getByText(course).waitFor();
  assert.equal(await main.locator("button.vote-tile").count(), 0);
  assert.equal(await main.getByRole("button", { name: "Submit" }).count(), 0);
});

test("the owl presents what the room rates best without a verdict", async (t) => {
  const page = await setup(t);
  for (const host of [true, false]) {
    await show(page, "spotlight", { ...round, ...(!host && me("Ari")) }, host);
    const copy = await page.locator(".stage-copy").innerText();
    assert.match(copy, /^Top rated\s+Dessert\s+2 responses$/i);
    assert.equal(await page.locator(".mood-neutral").count(), 1);
  }
});

test("the shared screen shows the averages, best first, and who was left out", async (t) => {
  const page = await setup(t);
  // The bars grow into place, unless a device asks for less motion.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 720 });
  await show(page, "results", round);
  assert.deepEqual(await rows(page), [
    "Dessert 5.0 1 vote",
    "Main course 4.0",
    "Starter 3.5",
    "Cheese No votes",
  ]);
  await page.getByText("Average out of 5").waitFor();
  assert.deepEqual(
    await page
      .locator(".ratings li")
      .evaluateAll((list) =>
        list.map((row) =>
          Math.round(
            (100 * row.querySelector("i")!.getBoundingClientRect().width) /
              row.clientWidth,
          ),
        ),
      ),
    [100, 80, 70, 0],
  );
  const text = await page.locator("main").innerText();
  assert.match(text, /2 responses · 1 skipped/);
  assert.doesNotMatch(text, /You |correct|wrong/);
});

test("a phone shows the player's own ratings beside the averages", async (t) => {
  const page = await setup(t);
  // With secret standings, only the player's own answer has a name.
  const secret = {
    ...round,
    secret: true,
    results: [results[1], { answer: [3, 4, 5, 0], points: 0 }],
  };
  for (const state of [round, secret]) {
    await show(page, "results", { ...state, ...me("Bo") }, false);
    assert.deepEqual(await rows(page), [
      "Dessert 5.0 1 vote",
      "Main course 4.0 You 4",
      "Starter 3.5 You 4",
      "Cheese No votes",
    ]);
  }
  // Someone who came late or did not finish in time.
  await show(page, "results", { ...round, ...me("Cleo") }, false);
  assert.equal((await rows(page)).length, 4);
  assert.equal(await page.getByText("You ", { exact: false }).count(), 0);
});

test("without votes the screens say so instead of made-up averages", async (t) => {
  const page = await setup(t);
  const empty = { ...round, results: [], count: 0 };
  await show(page, "spotlight", empty);
  await page.getByRole("heading", { name: "No votes this time" }).waitFor();
  await show(page, "results", empty);
  assert.match(
    await page.locator("main").innerText(),
    /0 responses · 3 skipped[^]*No votes this time/,
  );
  assert.equal(await page.locator(".ratings li").count(), 0);
});

const long = "with a sauce of mushrooms from the forest behind the cabin ";
const six = ["Bread", "Soup", "Salad", "Fish", "Cake", "Coffee"];
const heavy = {
  words: ask(six),
  photos: ask(six, true),
  "long words": ask(
    six.map((name) => (name + " " + long.repeat(3)).slice(0, 120)),
  ),
  "a photo on top": { ...ask(six, true), image },
};
// Only for phones. On the shared screen, no question type has room for this.
const oneWord = ask(
  six.map((name) => name + "x".repeat(110)),
  true,
);
// Each of them misses one vote, so that every row has all of its parts.
const crowd = Array.from({ length: 12 }, (_, i) => ({
  name: "P" + i,
  points: 0,
  answer: six.map((_, j) => (i === j ? 0 : 1 + ((i * 7 + j * j) % 5))),
}));

test("six things fit the shared screen, before and after the vote", async (t) => {
  const page = await setup(t);
  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
  ])
    for (const [name, question] of Object.entries(heavy))
      for (const phase of ["question", "results"] as const) {
        await page.setViewportSize({ width, height });
        await show(page, phase, { question, results: crowd, count: 12 });
        await decoded(page);
        const where = `${name}, ${phase} on ${width} × ${height}`;
        const last = page.locator(".vote-tile, .ratings li").last();
        const box = (await last.boundingBox())!;
        const footer = (await page.locator("footer").boundingBox())!;
        assert.ok(box.y + box.height <= footer.y + 1, where + " is covered");
        const tall = await page.evaluate(() => document.body.scrollHeight);
        assert.ok(tall <= height, `${where} takes ${tall}`);
      }
});

test("six rows of five buttons fit small phones with the touch size of other buttons", async (t) => {
  const page = await setup(t);
  for (const [width, height] of [
    [360, 640],
    [390, 844],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    await show(
      page,
      "question",
      { question: { ...ask(), type: "rating", options: [] }, ...me("P9") },
      false,
    );
    const usual = (await page.locator(".vote-tile").first().boundingBox())!;
    for (const [name, question] of Object.entries({ ...heavy, oneWord }))
      for (const phase of ["question", "results"] as const) {
        const where = `${name}, ${phase} on ${width}`;
        await show(
          page,
          phase,
          { question, results: crowd, count: 12, ...me("P9") },
          false,
        );
        await decoded(page);
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth),
          width,
          where,
        );
        const parts = page.locator(
          ".rate-name span, .rate-name img, .vote-tile, .ratings li :is(b, small, span, img)",
        );
        for (const box of await parts.evaluateAll((all) =>
          all.map((el) => ({
            text: el.textContent,
            cut: el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0,
            ...el.getBoundingClientRect().toJSON(),
          })),
        )) {
          const which = `${where}: ${box.text}`;
          assert.ok(box.left >= 0 && box.right <= width, which);
          assert.equal(box.cut, false, which + " is cut");
        }
        if (phase === "results") continue;
        const tiles = page.locator(".vote-tile");
        assert.equal(await tiles.count(), 30, where);
        for (const tile of await tiles.all()) {
          const box = (await tile.boundingBox())!;
          assert.ok(box.height >= usual.height, `${where}: ${box.height}`);
          assert.ok(box.width >= usual.width - 1, `${where}: ${box.width}`);
        }
      }
  }
});
