import { after, before, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, type Browser, type Page } from "playwright";
import type { Question, Quiz } from "../src/types.ts";
import { click, draft, evening, question } from "./evening.ts";
import { tall, wide } from "./photo.ts";

// Find the spot from the editor to the report, on the real server. Drawing and
// pointing in detail is in test/spot-screen.test.ts.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const spot = (patch: Partial<Question> = {}) =>
  question({
    type: "spot",
    prompt: "Where is Lisbon?",
    image: wide,
    options: [],
    correct: [3000, 4000, 1000, 10_000, 5000],
    seconds: 60,
    ...patch,
  });
const photoOf = (page: Page) => page.locator(".spot").first();
async function pointAt(page: Page, across: number, down: number) {
  const { width, height } = (await photoOf(page).boundingBox())!;
  const position = { x: across * width, y: down * height };
  await photoOf(page).click({ position });
}
const file = (image: string) => ({
  name: "photo.png",
  mimeType: "image/png",
  buffer: Buffer.from(image.split(",")[1], "base64"),
});
function near(actual: unknown, expected: number[]) {
  assert.ok(Array.isArray(actual) && actual.length === expected.length);
  for (const [i, n] of actual.entries())
    assert.ok(Math.abs(n - expected[i]) <= 100, `${actual} is not ${expected}`);
}

async function editor(t: TestContext, questions: Question[]) {
  const { api, open } = await evening(t, browser, draft({ questions }));
  const page = await open("/", 1100);
  const edit = async () => {
    await page.locator(".pack").filter({ hasText: "Draft" }).click();
    await click(page, "Edit quiz");
  };
  const save = async () => {
    await click(page, "Save quiz");
    await page.getByRole("heading", { name: "My quizzes" }).waitFor();
    const { quizzes } = await api("library");
    return quizzes.find((q: Quiz) => q.id === "a").questions[0] as Question;
  };
  await edit();
  const circle = page.getByRole("slider", { name: "Right spot" });
  const size = page.getByRole("slider", { name: "Size of the circle" });
  return { page, edit, save, circle, size };
}

test("a host draws a circle, moves it, sizes it and finds it again", async (t) => {
  const { page, edit, save, circle, size } = await editor(t, [
    question({ image: wide, stepPhoto: true }),
  ]);
  await page.getByLabel("Question type").selectOption("Find the spot");
  assert.equal(await page.getByLabel(/step by step/).count(), 0);
  await click(page, "Save quiz");
  await page
    .getByRole("alert")
    .getByText("Question 1 · Place the circle on the photo.")
    .waitFor();
  assert.equal(
    await circle.evaluate((e) => e === document.activeElement),
    true,
  );
  assert.equal(await size.count(), 0, "nothing to size yet");
  await pointAt(page, 0.3, 0.4);
  await page.locator(".spot-area").waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);
  await circle.press("Shift+ArrowRight");
  await circle.press("ArrowUp");
  assert.equal(
    await circle.getAttribute("aria-valuetext"),
    "35% from left, 39% from top",
  );
  await size.press("ArrowRight");
  assert.match((await size.getAttribute("aria-valuetext"))!, /^2\d%/);
  await size.press("Home");
  assert.equal(await size.getAttribute("aria-valuetext"), "10% of the photo");
  await size.press("End");
  assert.equal(await size.getAttribute("aria-valuetext"), "100% of the photo");
  await size.fill("1500");
  const saved = await save();
  near(saved.correct, [3500, 3900, 1500, 10_000, 5000]);
  assert.equal(saved.stepPhoto, undefined);
  await edit();
  const says = await circle.getAttribute("aria-valuetext");
  assert.match(says!, /^35% from left, 39% from top$/);
  assert.equal(await size.inputValue(), "1500");
  // Nothing was changed, so the browser has nothing to ask about.
  assert.deepEqual((await save()).correct, saved.correct);
});

test("another photo takes the circle away and says so", async (t) => {
  const { page, save, circle } = await editor(t, [spot()]);
  await page.locator(".spot-area").waitFor();
  const note = page.getByText("The circle is gone, because the photo changed.");
  assert.equal(await note.count(), 0);
  const input = page.getByLabel("Question photo", { exact: true });
  await input.first().setInputFiles(file(tall));
  await note.waitFor();
  assert.equal(await page.locator(".spot-area").count(), 0);
  assert.equal(await circle.getAttribute("aria-valuetext"), "Not placed yet");
  await click(page, "Save quiz");
  await page.getByText("Place the circle on the photo.").waitFor();
  await pointAt(page, 0.5, 0.75);
  await page.locator(".spot-area").waitFor();
  assert.equal(await note.count(), 0);
  // The circle now has the shape of the new photo.
  near((await save()).correct, [5000, 7500, 1000, 5000, 10_000]);
});

test("without a photo there is nothing to point at, and the editor asks for one", async (t) => {
  const { page, save } = await editor(t, [spot()]);
  await click(page, "Remove Question photo");
  await page
    .getByText("The circle is gone, because the photo changed.")
    .waitFor();
  await page.getByText("Add a question photo first").waitFor();
  assert.equal(await page.locator(".spot").count(), 0);
  await click(page, "Save quiz");
  await page
    .getByRole("alert")
    .getByText("Question 1 · Add a photo to point at.")
    .waitFor();
  const button = page.getByRole("button", { name: "Choose Question photo" });
  assert.equal(await button.getAttribute("aria-invalid"), "true");
  const input = page.getByLabel("Question photo", { exact: true });
  await input.first().setInputFiles(file(wide));
  await pointAt(page, 0.5, 0.5);
  near((await save()).correct, [5000, 5000, 1000, 10_000, 5000]);
});

const shot = (page: Page) => page.locator(".spot").getAttribute("aria-label");
const rightSpot = "The right spot is 30% from left, 40% from top.";

test("a room points at a photo, sees where everyone did and finds it in the report", async (t) => {
  const quiz = draft({ questions: [spot()] });
  const { host, player } = await evening(t, browser, quiz);
  const { page, pin } = await host("Draft");
  const [ari, bo] = [await player(pin, "Ari"), await player(pin, "Bo")];
  await page.getByText("2 joined").waitFor();
  await click(page, "Start quiz");
  for (const [phone, x, y] of [
    [ari, 0.3, 0.4],
    [bo, 0.8, 0.9],
  ] as const) {
    await pointAt(phone, x, y);
    assert.equal(await phone.locator(".spot-area").count(), 0);
    await click(phone, "Submit");
  }
  await ari.locator(".receipt").getByText("Correct!").waitFor();
  await bo.locator(".receipt").getByText("Not quite!").waitFor();
  await page.getByText("2 / 2 answered").waitFor();
  assert.equal(await page.locator(".spot-area, .spot-mark").count(), 0);
  await click(page, "Reveal answers");
  await page.locator("[data-phase=results] .spot-area").waitFor();
  assert.equal(await shot(page), `Question photo. ${rightSpot} 2 marks.`);
  await bo.locator("[data-phase=results] .spot-area").waitFor();
  assert.match((await shot(bo))!, /Your mark is 80% from left, 90% from top/);
  await click(page, "Show podium");
  await click(page, "Finish");
  await click(page, "Reports");
  await page.locator(".sheet details summary").first().click();
  const [first, second] = await page.locator(".round-response").allInnerTexts();
  assert.match(first, /^Ari · 30% from left, 40% from top · \d+ pts/);
  assert.match(second, /^Bo · 80% from left, 90% from top · 0 pts/);
  await page.getByText("Answer · 30% from left, 40% from top").waitFor();
  assert.equal(await shot(page), `Question photo. ${rightSpot} 2 marks.`);
  const download = page.waitForEvent("download");
  await click(page, "Download answers (CSV)");
  const csv = await readFile(await (await download).path(), "utf8");
  assert.match(csv, /"Bo","80% from left, 90% from top",0,/);
});

test("practice and flashcards show the area only with the answer", async (t) => {
  const { open } = await evening(
    t,
    browser,
    draft({ questions: [spot(), spot({ image: tall, prompt: "And here?" })] }),
  );
  const page = await open();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Practice");
  await pointAt(page, 0.31, 0.41);
  assert.equal(await page.locator(".spot").count(), 1, "one photo");
  assert.equal(await page.locator(".spot-area").count(), 0);
  await click(page, "Submit");
  await page.getByRole("heading", { name: "Correct!" }).waitFor();
  await page.getByText("+1000 pts").waitFor();
  assert.match((await shot(page))!, /Your mark is 31% from left, 41% from top/);
  assert.equal(await page.locator(".spot-area").count(), 1);
  await click(page, "Next");
  await pointAt(page, 0.9, 0.9);
  await click(page, "Submit");
  await page.getByText("Your answer · 90% from left, 90% from top").waitFor();
  await click(page, "Finish");
  await page.getByText("1000 points").waitFor();
  await click(page, "Library");
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Flashcards");
  assert.equal(await page.locator(".spot-area").count(), 0);
  assert.equal(await shot(page), "Question photo.");
  await click(page, "Show answer");
  await page.locator(".spot-area").waitFor();
  assert.equal(await shot(page), "Question photo. " + rightSpot);
  assert.equal(await page.locator(".spot, .sample").count(), 1, "one photo");
});

test("an assignment takes a mark on a phone and keeps the area to itself", async (t) => {
  const { api, open } = await evening(
    t,
    browser,
    draft({ questions: [spot()] }),
  );
  const { id } = await api("assign", { id: "a" });
  const page = await open("/?task=" + id);
  await page.getByLabel("Your name").fill("Cleo");
  await pointAt(page, 0.3, 0.45);
  await click(page, "Submit");
  await page.getByText("Answer saved for submission").waitFor();
  assert.equal(
    await shot(page),
    "Question photo. Your mark is 30% from left, 45% from top.",
  );
  assert.equal(await page.locator(".spot-area").count(), 0);
  await click(page, "Submit assignment");
  await page.getByRole("heading", { name: "Submitted" }).waitFor();
  await page.getByText("1000 points").waitFor();
});
