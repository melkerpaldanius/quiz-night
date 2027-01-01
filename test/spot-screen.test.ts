import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Locator, Page } from "playwright";
import { spotBox, tall, wide } from "./photo.ts";
import { setup, untilScrolled } from "./stage.ts";

// Pointing at a photo, and what the screens show of it. The rules are in
// test/spot.test.ts, and a whole evening is in test/spot-evening.test.ts.

const shapes = { wide, tall };
const keys = {
  wide: [3000, 4000, 1500, 10_000, 5000],
  tall: [3000, 4000, 1500, 5000, 10_000],
};
type Shape = keyof typeof shapes;
const ask = (shape: Shape, correct: number[] = []) => ({
  question: {
    type: "spot",
    prompt: "Where is Lisbon?",
    image: shapes[shape],
    options: [],
    correct,
  },
});
const phone = { width: 390, height: 844 };
const tv = { width: 1280, height: 720 };

async function screen(t: TestContext, size = phone) {
  const p = await setup(t);
  await p.setViewportSize(size);
  // Measure where things are, not where they come from.
  await p.emulateMedia({ reducedMotion: "reduce" });
  const host = size === tv;
  const show = (phase: string, patch: object) =>
    p.evaluate(
      ([phase, patch, host]) =>
        (window as any).tv(
          phase,
          host ? patch : { me: { name: "Mimi", score: 0 }, ...(patch as {}) },
          host,
        ),
      [phase, patch, host] as const,
    );
  const votes = () =>
    p.evaluate(() =>
      (window as any).calls
        .filter(({ event }: any) => event === "vote")
        .map(({ params }: any) => params.answer),
    ) as Promise<number[][]>;
  const mark = p.getByRole("slider", { name: "Your mark" });
  const submit = p.getByRole("button", { name: "Submit" });
  return { p, show, votes, mark, submit };
}

const boxOf = async (item: Locator) => (await item.boundingBox())!;
const centerOf = async (item: Locator) => {
  const { x, y, width, height } = await boxOf(item);
  return { x: x + width / 2, y: y + height / 2 };
};
// Where the center of something is, as shares of the photo below it.
async function shareIn(p: Page, item: Locator) {
  const { x, y, width, height } = await boxOf(p.locator(spotBox));
  const center = await centerOf(item);
  return [(center.x - x) / width, (center.y - y) / height];
}
function near(actual: number[], expected: number[], off: number) {
  assert.equal(actual.length, expected.length);
  for (const [i, n] of actual.entries())
    assert.ok(Math.abs(n - expected[i]) <= off, `${actual} is not ${expected}`);
}
async function tapAt(p: Page, across: number, down: number) {
  const { x, y, width, height } = await boxOf(p.locator(spotBox));
  await p.mouse.click(x + across * width, y + down * height);
}

for (const shape of ["wide", "tall"] as const)
  test(`a phone points at a ${shape} photo, corrects the mark and then submits`, async (t) => {
    const { p, show, votes, mark, submit } = await screen(t);
    await show("question", ask(shape));
    const photo = await boxOf(p.locator(spotBox + " img"));
    near([photo.width / photo.height], [shape === "wide" ? 2 : 0.5], 0.01);
    assert.ok(photo.x >= 0 && photo.x + photo.width <= phone.width);
    assert.ok(photo.width > 150 && photo.height > 150, "large enough to hit");
    assert.equal(await submit.isDisabled(), true);
    await tapAt(p, 0.8, 0.1);
    near(await shareIn(p, mark), [0.8, 0.1], 0.005);
    await tapAt(p, 0.25, 0.75);
    near(await shareIn(p, mark), [0.25, 0.75], 0.005);
    assert.deepEqual(await votes(), [], "a tap is no answer yet");
    await submit.click();
    const [answer, ...more] = await votes();
    assert.deepEqual(more, []);
    assert.ok(answer.every(Number.isInteger), String(answer));
    // A pixel is about half a percent of the photo.
    near(answer, [2500, 7500], 100);
  });

test("the next photo starts without the mark of the one before", async (t) => {
  const { p, show, mark, submit } = await screen(t);
  await show("question", ask("wide"));
  await tapAt(p, 0.2, 0.3);
  assert.equal(await submit.isDisabled(), false);
  // Another player answers. The mark stays where it is.
  await show("question", { ...ask("wide"), count: 1 });
  assert.match((await mark.getAttribute("aria-valuetext"))!, /^20%/);
  await show("question", { ...ask("tall"), index: 1 });
  assert.equal(await submit.isDisabled(), true);
  assert.equal(await mark.getAttribute("aria-valuetext"), "Not placed yet");
});

test("a mark follows the finger that drags it, enlarged where the finger hides it", async (t) => {
  const { p, show, votes, mark, submit } = await screen(t);
  await show("question", ask("tall"));
  await tapAt(p, 0.5, 0.7);
  const lens = p.locator(".spot-lens");
  assert.equal(await lens.count(), 0);
  const { width, height } = await boxOf(p.locator(spotBox));
  const { x, y } = await centerOf(mark);
  // Take hold beside the middle. The mark must not jump there.
  await p.mouse.move(x + 14, y - 10);
  await p.mouse.down();
  near(await shareIn(p, mark), [0.5, 0.7], 0.005);
  await p.mouse.move(x + 14 - 0.2 * width, y - 10 + 0.1 * height, { steps: 4 });
  near(await shareIn(p, mark), [0.3, 0.8], 0.005);
  const seen = await boxOf(lens);
  assert.ok(seen.y + seen.height < (await centerOf(mark)).y - 24, "in sight");
  assert.ok(seen.x >= 0 && seen.x + seen.width <= phone.width);
  // The middle of the lens shows the very place of the mark.
  const enlarged = await boxOf(lens.locator("img"));
  const middle = await centerOf(lens);
  near(
    [
      (middle.x - enlarged.x) / enlarged.width,
      (middle.y - enlarged.y) / enlarged.height,
    ],
    [0.3, 0.8],
    0.006,
  );
  await p.mouse.move(x + 2000, y + 14, { steps: 2 });
  near(await shareIn(p, mark), [1, 0.73], 0.02);
  await p.mouse.up();
  assert.equal(await lens.count(), 0);
  // Letting go is no tap beside the photo.
  near(await shareIn(p, mark), [1, 0.73], 0.02);
  await submit.click();
  near((await votes())[0], [10_000, 7300], 200);
});

test("the lens stays in sight when the mark is near the top of the screen", async (t) => {
  const { p, show, mark } = await screen(t);
  await show("question", ask("tall"));
  await tapAt(p, 0.02, 0.02);
  const { x, y } = await centerOf(mark);
  await p.mouse.move(x, y);
  await p.mouse.down();
  const lens = await boxOf(p.locator(".spot-lens"));
  assert.ok(lens.y >= 0 && lens.x >= 0, JSON.stringify(lens));
  await p.mouse.up();
});

test("a swipe across the photo scrolls the page and places no mark", async (t) => {
  const small = { width: 390, height: 500 };
  const { p, show, mark, submit } = await screen(t, small);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  async function swipe({ x, y }: { x: number; y: number }, up: number) {
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: y === undefined ? [] : [{ x, y }],
      });
    await touch("touchStart", y);
    for (let i = 1; i <= 10; i++) await touch("touchMove", y - (up * i) / 10);
    await touch("touchEnd");
  }
  await show("question", ask("tall"));
  const photo = await centerOf(p.locator(spotBox));
  await untilScrolled(p, () => swipe(photo, 100));
  assert.ok((await p.evaluate(() => scrollY)) > 40);
  assert.equal(await submit.isDisabled(), true);
  assert.equal(await mark.getAttribute("aria-valuetext"), "Not placed yet");
  // The mark itself moves instead, or nobody could adjust it upwards.
  await p.evaluate(() => scrollTo(0, 0));
  await tapAt(p, 0.5, 0.5);
  await swipe(await centerOf(mark), 60);
  near(await shareIn(p, mark), [0.5, 0.293], 0.01);
  assert.equal(await p.evaluate(() => scrollY), 0);
});

test("arrow keys place and move the mark, and a screen reader hears where it is", async (t) => {
  const { p, show, votes, mark, submit } = await screen(t);
  await show("question", ask("wide"));
  await p.locator(spotBox).waitFor();
  const says = () => mark.getAttribute("aria-valuetext");
  await mark.focus();
  assert.equal(await says(), "Not placed yet");
  assert.match(
    await mark.evaluate(
      (e) =>
        document.getElementById(e.getAttribute("aria-describedby")!)!
          .textContent!,
    ),
    /arrow keys.*Shift/,
  );
  await p.keyboard.press("ArrowLeft");
  assert.equal(await says(), "50% from left, 50% from top");
  await p.keyboard.press("ArrowLeft");
  await p.keyboard.press("ArrowDown");
  assert.equal(await says(), "49% from left, 51% from top");
  await p.keyboard.press("Shift+ArrowRight");
  await p.keyboard.press("Shift+ArrowUp");
  assert.equal(await says(), "54% from left, 46% from top");
  assert.equal(await mark.getAttribute("aria-valuenow"), "54");
  for (let i = 0; i < 12; i++) await p.keyboard.press("Shift+ArrowRight");
  assert.equal(await says(), "100% from left, 46% from top");
  // The keyboard leaves the photo and comes to the button.
  await p.keyboard.press("Tab");
  assert.equal(
    await submit.evaluate((e) => e === document.activeElement),
    true,
  );
  await p.keyboard.press("Enter");
  assert.deepEqual(await votes(), [[10_000, 4600]]);
});

test("Enter places the mark in the middle, and a tap hands over to the arrow keys", async (t) => {
  const { p, show, mark } = await screen(t);
  await show("question", ask("wide"));
  await p.locator(spotBox).waitFor();
  await mark.focus();
  await p.keyboard.press("Enter");
  assert.equal(
    await mark.getAttribute("aria-valuetext"),
    "50% from left, 50% from top",
  );
  await tapAt(p, 0.2, 0.3);
  // A second press is no reason to jump back.
  await p.keyboard.press("Enter");
  await p.keyboard.press("ArrowRight");
  assert.equal(
    await mark.getAttribute("aria-valuetext"),
    "21% from left, 30% from top",
  );
});

test("a photo takes no mark while an answer is on its way or the Wi-Fi is gone", async (t) => {
  const { p, show, votes, mark, submit } = await screen(t);
  await show("question", ask("wide"));
  await tapAt(p, 0.2, 0.3);
  await p.evaluate("window.silent = true");
  await submit.click();
  await tapAt(p, 0.8, 0.8);
  const says = await mark.getAttribute("aria-valuetext");
  assert.equal(says, "20% from left, 30% from top");
  assert.equal((await votes()).length, 1);
  // The mark is still there when the answer has to be sent again.
  await p.evaluate("window.reply(new Error('timeout'))");
  await p.getByText("No response").waitFor();
  await submit.click();
  assert.equal((await votes()).length, 2);
});

test("a GIF stands still under the finger for those who want less motion", async (t) => {
  const { p, show, mark } = await screen(t);
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  await show("question", {
    question: { ...ask("wide").question, image },
  });
  await p.locator('.spot img[src^="data:image/png"]').waitFor();
  await tapAt(p, 0.5, 0.5);
  const { x, y } = await centerOf(mark);
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.locator('.spot-lens img[src^="data:image/png"]').waitFor();
  await p.mouse.up();
});

for (const shape of ["wide", "tall"] as const)
  test(`the shared screen shows a ${shape} photo, and takes no mark`, async (t) => {
    const { p, show, mark } = await screen(t, tv);
    await show("question", ask(shape));
    const photo = await boxOf(p.locator(".live-prompt img"));
    near([photo.width / photo.height], [shape === "wide" ? 2 : 0.5], 0.01);
    assert.ok(photo.height > 250, "seen from the sofa");
    assert.equal(await mark.count(), 0);
    assert.equal(await p.getByRole("button", { name: "Submit" }).count(), 0);
    assert.equal(await p.getByLabel("Your answer").count(), 0);
    assert.equal(await p.locator(".spot-area").count(), 0);
    await fits(p);
  });

async function fits(p: Page) {
  const [wide, high] = await p.evaluate(() => [
    document.documentElement.scrollWidth - innerWidth,
    document.documentElement.scrollHeight - innerHeight,
  ]);
  assert.ok(wide <= 0 && high <= 1, `${wide} × ${high} px too large`);
}

test("the longest golden question leaves room for the photo and every button", async (t) => {
  const { p, show } = await screen(t, tv);
  const prompt = "Where in this picture is the lighthouse? ".repeat(8);
  for (const shape of ["wide", "tall"] as const)
    for (const [phase, key] of [
      ["question", []],
      ["results", keys[shape]],
    ] as const) {
      const { question } = ask(shape, [...key]);
      await show(phase, {
        question: { ...question, prompt: prompt.slice(0, 300), golden: true },
        results: crowd.slice(0, 20),
      });
      const photo = await boxOf(p.locator(".live img").first());
      assert.ok(photo.height > 200, `${phase} ${photo.height}`);
      await fits(p);
    }
});

async function checkCircle(p: Page, shape: Shape) {
  const circle = await boxOf(p.locator(spotBox + " .spot-area"));
  const photo = await boxOf(p.locator(spotBox + " img"));
  near([circle.width / circle.height], [1], 0.03);
  near(await shareIn(p, p.locator(".spot-area")), [0.3, 0.4], 0.01);
  const longer = Math.max(photo.width, photo.height);
  // Drawn as large as it is graded.
  near([circle.width / longer], [(2 * keys[shape][2]) / 10_000], 0.01);
}

const crowd = Array.from({ length: 100 }, (_, i) => ({
  name: "Player number " + i,
  answer: [(i * 37) % 101, (i * 61) % 101].map((n) => n * 100),
  points: i % 3 ? 0 : 900,
}));

for (const shape of ["wide", "tall"] as const)
  for (const secret of [undefined, true])
    test(`the shared screen shows 100 marks on a ${shape} photo without a name${secret ? ", standings secret" : ""}`, async (t) => {
      const { p, show } = await screen(t, tv);
      const round = {
        ...ask(shape, keys[shape]),
        results: crowd,
        participants: 100,
        count: 100,
        secret,
      };
      await show("spotlight", round);
      await checkCircle(p, shape);
      assert.equal(await p.locator(".spot-mark").count(), 100);
      await fits(p);
      await show("results", round);
      await checkCircle(p, shape);
      assert.equal(await p.locator(".spot-mark").count(), 100);
      near(
        await shareIn(p, p.locator(".spot-mark").nth(1)),
        [0.37, 0.61],
        0.01,
      );
      const picture = p.locator(".spot");
      assert.equal(await picture.innerText(), "");
      assert.doesNotMatch(await picture.innerHTML(), /Player/);
      assert.equal(
        await picture.getAttribute("aria-label"),
        "Question photo. The right spot is 30% from left, 40% from top. 100 marks.",
      );
      assert.equal(await p.locator(".live-prompt img").count(), 0, "once");
      await fits(p);
    });

test("a phone sees its own mark, the right area and the result, but no other marks", async (t) => {
  const { p, show } = await screen(t);
  const results = [
    ...crowd.slice(0, 5),
    { name: "Mimi", answer: [9000, 1000], points: 0 },
  ];
  const round = { ...ask("tall", keys.tall), results, participants: 6 };
  for (const phase of ["spotlight", "results"]) {
    await show(phase, round);
    await checkCircle(p, "tall");
    assert.equal(await p.locator(".spot-mark").count(), 1);
    near(
      await shareIn(p, p.locator(".spot-mark[data-mine]")),
      [0.9, 0.1],
      0.01,
    );
    assert.equal(
      await p.locator(".spot").getAttribute("aria-label"),
      "Question photo. The right spot is 30% from left, 40% from top. Your mark is 90% from left, 10% from top.",
    );
    assert.equal(await p.locator(".spot").count(), 1);
    const wide = await p.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    );
    assert.equal(wide, false);
  }
  await p.getByText("Wrong · 0 points").waitFor();
  // Someone who came late or did not answer still learns where it was.
  await show("results", { ...round, results: crowd.slice(0, 5) });
  assert.equal(await p.locator(".spot-mark").count(), 0);
  await checkCircle(p, "tall");
});

test("before the reveal neither the drum roll nor a receipt shows a circle", async (t) => {
  const { p, show } = await screen(t);
  await show("question", { ...ask("wide"), voted: true, myCorrect: false });
  await p.getByText("Answer received").waitFor();
  assert.equal(await p.locator(".spot, .live-prompt").count(), 0);
  await show("locked", ask("wide"));
  await p.getByText("Answers locked!").waitFor();
  assert.equal(await p.locator(".spot, .spot-area").count(), 0);
});
