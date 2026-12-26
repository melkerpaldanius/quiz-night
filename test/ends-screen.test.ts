import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Locator, Page } from "playwright";
import { setup, untilScrolled } from "./stage.ts";

// How two ends look and what the sliders send. The rules are in ends.test.ts and
// ends-live.test.ts, and a whole evening is in ends-flow.test.ts.
const image =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='500' height='400'%3E%3Crect width='500' height='400' fill='%23ff9955'/%3E%3C/svg%3E";
const trio = ["Swimming", "Hiking", "Reading"];
const six = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Sunday"];
const ask = (things = trio, photos = false, ends = ["Beach", "Mountains"]) => ({
  type: "ends",
  prompt: "Where does it belong?",
  ends,
  options: things.map((text) => ({ text, ...(photos && { image }) })),
  correct: [],
  seconds: 20,
});
const small = { width: 360, height: 640 };
const phones = [small, { width: 390, height: 844 }];

async function screen(t: TestContext, viewport = small) {
  const p = await setup(t);
  await p.setViewportSize(viewport);
  await p.emulateMedia({ reducedMotion: "reduce" });
  const show = (phase: string, patch: object, host = false) =>
    p.evaluate(
      ([phase, patch, host]) => (window as any).tv(phase, patch, host),
      [
        phase,
        host ? patch : { me: { name: "Ari", score: 0 }, ...patch },
        host,
      ] as const,
    );
  const votes = () =>
    p.evaluate(() =>
      (window as any).calls
        .filter(({ event }: any) => event === "vote")
        .map(({ params }: any) => params),
    );
  const slider = (name: string) => p.getByRole("slider", { name });
  const submit = p.getByRole("button", { name: "Submit" });
  return { p, show, votes, slider, submit };
}
const boxOf = async (item: Locator) => (await item.boundingBox())!;
const said = (item: Locator) => item.getAttribute("aria-valuetext");
const scrolled = (p: Page) => p.evaluate(() => scrollY);
const sideways = (p: Page) =>
  p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

// Where the grip is for a step. Half of it stays inside the line at each end.
async function pointOf(item: Locator, step: number) {
  const { x, y, width, height } = await boxOf(item);
  return { x: x + 17 + ((width - 34) * step) / 10, y: y + height / 2 };
}

test("the keyboard places every thing, and only then can a player submit", async (t) => {
  const { p, show, votes, slider, submit } = await screen(t);
  await show("question", { question: ask() });
  await p.getByText("Place each one between the two ends.").waitFor();
  assert.equal(await p.getByText("Not placed yet").count(), 3);
  await p.getByText("3 left to place").waitFor();
  assert.equal(await said(slider("Swimming")), "Not placed yet");
  await slider("Swimming").focus();
  await p.keyboard.press("Home");
  assert.equal(await said(slider("Swimming")), "0 of 10, towards Beach");
  for (let i = 0; i < 3; i++) await p.keyboard.press("ArrowRight");
  assert.equal(await said(slider("Swimming")), "3 of 10, towards Beach");
  assert.equal(await submit.isDisabled(), true);
  await p.keyboard.press("Tab");
  await p.keyboard.press("End");
  assert.equal(await said(slider("Hiking")), "10 of 10, towards Mountains");
  assert.equal(await submit.isDisabled(), true);
  // The middle is one step away and back.
  await p.keyboard.press("Tab");
  await p.keyboard.press("ArrowRight");
  await p.keyboard.press("ArrowLeft");
  assert.equal(await said(slider("Reading")), "5 of 10, in the middle");
  await p.getByText("Everything has a place").waitFor();
  assert.equal(await p.getByText("Not placed yet").count(), 0);
  await p.keyboard.press("Tab");
  await p.keyboard.press("Enter");
  assert.deepEqual(await votes(), [{ index: 0, answer: [3, 10, 5] }]);
  const receipt = await p.locator(".receipt").innerText();
  assert.match(receipt, /Answer received/);
  assert.doesNotMatch(receipt, /correct|wrong/i);
});

test("a tap on the grip means the middle, and a tap on a name means nothing", async (t) => {
  const { p, show, votes, slider, submit } = await screen(t);
  await show("question", { question: ask() });
  for (const name of trio) await p.getByText(name, { exact: true }).click();
  await p.getByText("Beach").click();
  assert.equal(await p.getByText("Not placed yet").count(), 3);
  const tap = async (name: string, step: number) => {
    const { x, y } = await pointOf(slider(name), step);
    await p.mouse.click(x, y);
  };
  await tap("Swimming", 5);
  assert.equal(await said(slider("Swimming")), "5 of 10, in the middle");
  await tap("Hiking", 0);
  await tap("Reading", 10);
  await tap("Reading", 8);
  await submit.click();
  assert.deepEqual(await votes(), [{ index: 0, answer: [5, 0, 8] }]);
});

test("a phone that ignores a tap beside the grip still gets the step under the finger", async (t) => {
  const { p, show, slider } = await screen(t);
  await show("question", { question: ask() });
  // Such a browser sends the click, but moves nothing by itself.
  await p.evaluate(() =>
    addEventListener("mousedown", (e) => e.preventDefault(), true),
  );
  for (const step of [9, 1, 5, 10, 0]) {
    const { x, y } = await pointOf(slider("Swimming"), step);
    await p.mouse.click(x, y);
    assert.equal(await slider("Swimming").inputValue(), String(step));
    assert.match((await said(slider("Swimming")))!, RegExp(`^${step} of 10`));
  }
});

type Point = { x: number; y: number };

// A finger that lands on a point, moves along a path and lets go. Without a path
// it is a tap. A mouse sends other events, so it proves nothing about phones.
async function finger(p: Page) {
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const touch = (type: string, touchPoints: Point[]) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: type as "touchMove",
      touchPoints,
    });
  return async (from: Point, ...path: [number, number][]) => {
    await touch("touchStart", [from]);
    for (const [dx, dy] of path)
      await touch("touchMove", [{ x: from.x + dx, y: from.y + dy }]);
    await touch("touchEnd", []);
  };
}

test("a finger that touches the grip or the line puts the mark there", async (t) => {
  const { p, show, votes, slider, submit } = await screen(t);
  const touch = await finger(p);
  await show("question", { question: ask() });
  for (const [name, ...steps] of [
    ["Swimming", 5],
    ["Hiking", 0, 5],
    ["Reading", 10, 8],
  ] as [string, ...number[]][])
    for (const step of steps) {
      await touch(await pointOf(slider(name), step));
      assert.match((await said(slider(name)))!, RegExp(`^${step} of 10`));
    }
  await submit.click();
  assert.deepEqual(await votes(), [{ index: 0, answer: [5, 5, 8] }]);
});

test("a click from a screen reader, without a place, takes the grip where it is", async (t) => {
  const { p, show, slider } = await screen(t);
  await show("question", { question: ask() });
  await slider("Swimming").dispatchEvent("click");
  assert.equal(await said(slider("Swimming")), "5 of 10, in the middle");
  await slider("Hiking").fill("8");
  await slider("Hiking").dispatchEvent("click");
  assert.equal(await slider("Hiking").inputValue(), "8");
});

test("a grip that nobody has touched looks different from one in the middle", async (t) => {
  const { p, show, slider } = await screen(t);
  await show("question", { question: ask() });
  const before = await slider("Swimming").screenshot();
  assert.deepEqual(await slider("Swimming").screenshot(), before);
  const { x, y } = await pointOf(slider("Swimming"), 5);
  await p.mouse.click(x, y);
  // Without the ring of the focus, which has nothing to do with it.
  await slider("Swimming").blur();
  assert.equal(await slider("Swimming").inputValue(), "5");
  assert.notDeepEqual(await slider("Swimming").screenshot(), before);
});

for (const viewport of phones)
  test(`a finger drags six sliders on ${viewport.width} × ${viewport.height} and the page stays put`, async (t) => {
    const { p, show, votes, slider, submit } = await screen(t, viewport);
    const drag = await finger(p);
    await show("question", { question: ask(six) });
    assert.equal(await sideways(p), 0);
    for (const [i, name] of six.entries()) {
      const item = slider(name);
      await item.scrollIntoViewIfNeeded();
      const { height } = await boxOf(item);
      assert.ok(height >= 44, `${name} is ${height} high`);
      const before = await scrolled(p);
      const from = await pointOf(item, 5);
      const to = await pointOf(item, i % 2 ? 2 : 9);
      const dx = to.x - from.x;
      // A finger that moves along a line also moves up and down a little.
      await drag(from, [dx / 8, 1], [dx / 2, 12], [dx, 40], [dx, 60]);
      assert.equal(await scrolled(p), before, name + " scrolled the page");
      assert.equal(await item.inputValue(), i % 2 ? "2" : "9");
    }
    await submit.click();
    assert.deepEqual(await votes(), [{ index: 0, answer: [9, 2, 9, 2, 9, 2] }]);
  });

test("a swipe up the page places nothing and moves no mark, wherever it starts", async (t) => {
  const { p, show, slider } = await screen(t);
  const swipe = await finger(p);
  const up = Array.from({ length: 10 }, (_, i): [number, number] => [
    0,
    -15 * (i + 1),
  ]);
  await show("question", { question: ask(six) });
  for (const step of [5, 1, 9]) {
    await p.evaluate(() => scrollTo(0, 0));
    const from = await pointOf(slider("Thursday"), step);
    await untilScrolled(p, () => swipe(from, ...up));
    assert.ok((await scrolled(p)) > 40);
    assert.equal(await p.getByText("Not placed yet").count(), 6, `at ${step}`);
  }
});

test("a swipe across a line that has its mark leaves the mark where it was", async (t) => {
  const { p, show, slider } = await screen(t);
  const swipe = await finger(p);
  await show("question", { question: ask(six) });
  await slider("Thursday").fill("3");
  assert.equal(await scrolled(p), 0);
  const from = await pointOf(slider("Thursday"), 9);
  await untilScrolled(p, () =>
    swipe(from, [0, -15], [0, -40], [0, -70], [0, -100]),
  );
  assert.ok((await scrolled(p)) > 40);
  assert.equal(await said(slider("Thursday")), "3 of 10, towards Beach");
});

test("a grip that has its place can be taken in any direction without scrolling", async (t) => {
  const { p, show, slider } = await screen(t);
  const drag = await finger(p);
  await show("question", { question: ask(six) });
  const friday = slider("Friday");
  await friday.fill("2");
  // Far enough down that the page could follow the finger both ways.
  await p.evaluate(() => scrollTo(0, 100));
  for (const down of [1, -1]) {
    const held = await pointOf(friday, Number(await friday.inputValue()));
    await drag(held, [0, 12 * down], [0, 50 * down], [0, 90 * down]);
    // A scroll would arrive with one of the next frames.
    await p.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    assert.equal(await scrolled(p), 100, "the page followed the finger");
  }
});

test("the names of the ends stay in view beside the last of many things", async (t) => {
  const { p, show, slider } = await screen(t, { width: 360, height: 420 });
  await show("question", { question: ask(six) });
  await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
  assert.ok((await scrolled(p)) > 300, "there is nothing to scroll");
  const names = await boxOf(p.getByText("Mountains"));
  const last = await boxOf(slider("Sunday"));
  assert.ok(names.y >= 0 && names.y + names.height <= last.y);
});

test("the next question starts untouched, and nothing moves while an answer is on its way", async (t) => {
  const { p, show, slider } = await screen(t);
  await show("question", { question: ask() });
  await slider("Hiking").fill("7");
  await show("question", { question: ask(), index: 1 });
  assert.equal(await p.getByText("Not placed yet").count(), 3);
  for (const name of trio) await slider(name).fill("7");
  await p.evaluate(() => ((window as any).silent = true));
  await p.getByRole("button", { name: "Submit" }).click();
  assert.equal(await slider("Swimming").isDisabled(), true);
  const { x, y } = await pointOf(slider("Swimming"), 1);
  await p.mouse.click(x, y);
  await (
    await finger(p)
  )({ x, y });
  assert.equal(await slider("Swimming").inputValue(), "7");
});

const names = ["Ari", "Bo", "Cleo", "Dani"];
const split = [
  [0, 5, 3],
  [1, 5, 3],
  [9, 5, 4],
  [10, 5, 4],
];
const round = {
  question: ask(),
  results: names.map((name, i) => ({ name, answer: split[i], points: 0 })),
  count: 4,
  participants: 5,
};
const line = (p: Page, i: number) => p.locator(".end-line").nth(i);
// The steps that these marks stand on.
const stepsOf = (p: Page, i: number, mark: string) =>
  line(p, i)
    .locator(mark)
    .evaluateAll((marks) =>
      marks.map((mark) => {
        const line = mark.parentElement!.getBoundingClientRect();
        const { left, width } = mark.getBoundingClientRect();
        const step = (10 * (left + width / 2 - line.left)) / line.width;
        return Math.round(step * 10) / 10;
      }),
    );

test("the shared screen shows the average, everyone's marks and no names", async (t) => {
  const { p, show } = await screen(t, { width: 1280, height: 720 });
  await show("results", round, true);
  assert.deepEqual(
    await p
      .locator(".ends li")
      .evaluateAll((rows) =>
        rows.map((row) => [
          row.firstElementChild!.textContent,
          row.children[1].textContent,
        ]),
      ),
    [
      ["Swimming", "5.0"],
      ["Hiking", "5.0"],
      ["Reading", "3.5"],
    ],
  );
  // The same average, and a different room.
  assert.deepEqual(await stepsOf(p, 0, ".end-average"), [5]);
  assert.deepEqual(await stepsOf(p, 1, ".end-average"), [5]);
  assert.deepEqual(await stepsOf(p, 2, ".end-average"), [3.5]);
  assert.deepEqual(await stepsOf(p, 0, ".end-mark"), [0, 1, 9, 10]);
  const agreed = await stepsOf(p, 1, ".end-mark");
  assert.equal(agreed.length, 4);
  for (const step of agreed) assert.ok(Math.abs(step - 5) < 0.4, String(step));
  await p
    .getByRole("img", {
      name: "Average 5 of 10, in the middle. 1 mark at 0, 1 at 1, 1 at 9 and 1 at 10.",
    })
    .waitFor();
  const text = await p.locator("main").innerText();
  assert.match(text, /4 responses · 1 skipped/);
  assert.match(text, /Beach[^]*Mountains/);
  assert.doesNotMatch(text, /Ari|Bo|Cleo|Dani|You|correct|wrong|points/);
});

test("a phone adds the player's own mark, also with secret standings", async (t) => {
  const { p, show } = await screen(t);
  const secret = {
    ...round,
    secret: true,
    results: round.results.map((result, i) =>
      i ? { answer: result.answer, points: 0 } : result,
    ),
  };
  for (const state of [round, secret]) {
    await show("results", state);
    for (const [i, step] of split[0].entries())
      assert.deepEqual(await stepsOf(p, i, ".end-mine"), [step]);
    assert.equal(await p.getByText("You", { exact: true }).count(), 3);
    await p.getByRole("img", { name: /Yours is at 0\.$/ }).waitFor();
    assert.equal(await sideways(p), 0);
  }
  // Someone who came late or did not finish in time.
  await show("results", { ...round, me: { name: "Eve", score: 0 } });
  assert.equal(await p.locator(".end-line").count(), 3);
  assert.equal(await p.locator(".end-mine").count(), 0);
});

test("the owl hands over to the lines without a verdict", async (t) => {
  const { p, show } = await screen(t);
  for (const host of [true, false]) {
    await show("spotlight", round, host);
    assert.match(
      await p.locator(".stage-copy").innerText(),
      /^Between two ends\s+Here is where you stand!\s+4 responses$/i,
    );
    assert.equal(await p.locator(".mood-neutral").count(), 1);
  }
});

test("without answers the screens say so instead of a made-up average", async (t) => {
  const { p, show } = await screen(t);
  const empty = { ...round, results: [], count: 0 };
  await show("spotlight", empty, true);
  await p.getByRole("heading", { name: "No votes this time" }).waitFor();
  for (const host of [true, false]) {
    await show("results", empty, host);
    const text = await p.locator("main").innerText();
    assert.match(text, /0 responses · 5 skipped[^]*No votes this time/);
    assert.equal(await p.locator(".end-line").count(), 0);
  }
});

const long = "in the middle of a long and very rainy summer ".repeat(3);
const ends = [
  ("Sun and " + long).slice(0, 60),
  ("Snow and " + long).slice(0, 60),
];
const heavy = {
  photos: ask(six, true),
  words: ask(
    six.map((day) => (day + " " + long).slice(0, 120)),
    true,
    ends,
  ),
  "a photo on top": { ...ask(six, true, ends), image },
};
// A full room, with each pile somewhere else.
const crowd = Array.from({ length: 100 }, (_, i) => ({
  name: "P" + i,
  points: 0,
  answer: [0, 10, 5, i % 11, i % 2 ? 0 : 10, (i * i) % 11],
}));
const decoded = (p: Page) =>
  p.evaluate(() =>
    Promise.all(Array.from(document.images, (i) => i.decode())).then(() => {}),
  );

test("six things and a room of 100 fit the shared screen, before and after the vote", async (t) => {
  const { p, show } = await screen(t);
  // A computer without the usual font may have a much wider one.
  await p.addStyleTag({
    content: ':root { font-family: "DejaVu Sans", Verdana, sans-serif }',
  });
  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
  ])
    for (const [name, question] of Object.entries(heavy))
      for (const phase of ["question", "results"]) {
        await p.setViewportSize({ width, height });
        await show(phase, { question, results: crowd, count: 100 }, true);
        await decoded(p);
        const where = `${name}, ${phase} on ${width} × ${height}`;
        const last = await boxOf(p.locator(".ends li").last());
        const footer = await boxOf(p.locator("footer"));
        assert.ok(last.y + last.height <= footer.y + 1, where + " is covered");
        const tall = await p.evaluate(() => document.body.scrollHeight);
        assert.ok(tall <= height, `${where} takes ${tall}`);
      }
});

test("six things fit the width of a small phone with every part in view", async (t) => {
  const { p, show } = await screen(t);
  await p.setViewportSize({ width: 320, height: 568 });
  const word = ask(Array(6).fill("W".repeat(120)), false, [
    "W".repeat(60),
    "M".repeat(60),
  ]);
  const questions = { ...heavy, "one long word": word };
  for (const [name, question] of Object.entries(questions))
    for (const phase of ["question", "results"]) {
      await show(phase, {
        question,
        results: crowd,
        count: 100,
        me: { name: "P1", score: 0 },
      });
      await decoded(p);
      const where = `${name}, ${phase}`;
      assert.equal(await p.locator(".ends li").count(), 6, where);
      assert.equal(await sideways(p), 0, where);
      const parts = p.locator(".ends :is(b, small, span, img, input, i)");
      for (const { left, right, text } of await parts.evaluateAll((all) =>
        all.map((el) => ({
          text: el.className + " " + el.textContent,
          ...el.getBoundingClientRect().toJSON(),
        })),
      ))
        assert.ok(left >= 0 && right <= 320, `${where}: ${text}`);
    }
});
