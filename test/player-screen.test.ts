import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./stage.ts";

// Answering, and what the screens say about the answers.

const options = ["Rome", "Paris", "London", "Oslo"].map((text) => ({ text }));
const ask = (type: string, patch: object = {}) => ({
  question: { type, prompt: "Where?", options, correct: [], ...patch },
});
const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

async function screen(t: TestContext) {
  const p = await setup(t);
  const show = (phase: string, patch: object, host = false) =>
    p.evaluate(
      ([phase, patch, host]) =>
        (window as any).tv(
          phase,
          host ? patch : { me: { name: "Mimi", score: 0 }, ...(patch as {}) },
          host,
        ),
      [phase, patch, host] as const,
    );
  const last = () =>
    p.evaluate(() => (window as any).calls.at(-1)) as Promise<any>;
  const tile = (text: string) => p.locator(".vote-tile", { hasText: text });
  return { p, show, last, tile };
}

test("leaving a picture round cancels its pending readiness retry", async (t) => {
  const { p, show } = await screen(t);
  await p.route("http://localhost/picture.gif", (route) =>
    route.fulfill({
      contentType: "image/gif",
      body: Buffer.from(image.split(",")[1], "base64"),
    }),
  );
  const ready = () =>
    p.evaluate(() =>
      (window as any).calls.filter(
        (call: { event: string }) => call.event === "picturesReady",
      ),
    );
  await show("loading", { pictures: ["/picture.gif"] });
  await p.waitForFunction(() => Boolean((window as any).acknowledge));
  assert.deepEqual(await ready(), [
    { event: "picturesReady", params: { pin: "123456", index: 0 } },
  ]);
  await show("question", ask("single"));
  await p.evaluate(async () => {
    (window as any).acknowledge(new Error("timeout"));
    await Promise.resolve();
  });
  assert.equal(
    (await ready()).length,
    1,
    "the cancelled round must not send another ready signal",
  );
});

test("an ordering shows each tapped place, can be changed and is sent when it is whole", async (t) => {
  const { p, show, last, tile } = await screen(t);
  await show("question", ask("order"));
  const submit = p.getByRole("button", { name: "Submit" });
  const place = (text: string) => tile(text).locator("b").innerText();
  for (const text of ["London", "Rome", "Paris"]) await tile(text).click();
  assert.deepEqual(
    [await place("London"), await place("Rome"), await place("Paris")],
    ["1", "2", "3"],
  );
  assert.equal(await submit.isDisabled(), true, "three of four");
  await tile("London").click();
  assert.deepEqual([await place("Rome"), await place("London")], ["1", "C"]);
  for (const text of ["London", "Oslo"]) await tile(text).click();
  await submit.click();
  assert.deepEqual((await last()).params.answer, [0, 1, 2, 3]);
});

test("a choice of several can be taken back, stands out and cannot be empty", async (t) => {
  const { p, show, last, tile } = await screen(t);
  await show("question", ask("multi"));
  const submit = p.getByRole("button", { name: "Submit" });
  const look = (text: string) =>
    tile(text).evaluate((e) => getComputedStyle(e).backgroundColor);
  assert.equal(await submit.isDisabled(), true);
  await tile("Rome").click();
  await tile("Paris").click();
  assert.notEqual(await look("Rome"), await look("Oslo"));
  await tile("Rome").click();
  await p.mouse.move(0, 0);
  assert.equal(await look("Rome"), await look("Oslo"));
  await submit.click();
  assert.deepEqual((await last()).params.answer, [1]);
});

// Every way to type a number is in scoring.test.ts. This is the form around it.
test("a number may have a comma and a typographic minus, and a wrong one is explained", async (t) => {
  const { p, show, last } = await screen(t);
  await show("question", ask("number", { options: [] }));
  const answer = p.getByLabel("Your answer");
  const submit = p.getByRole("button", { name: "Submit" });
  const alert = p.getByRole("alert");
  await answer.fill("1.000,5");
  await alert.getByText("Enter a number such as 7 or −3.5.").waitFor();
  assert.equal(await submit.isDisabled(), true);
  await answer.fill(" −3,5 ");
  await alert.waitFor({ state: "detached" });
  await submit.click();
  assert.deepEqual(await last(), {
    event: "vote",
    params: { index: 0, answer: "-3.5" },
  });
});

test("an answer on its way cannot be sent twice, and silence is explained", async (t) => {
  const { p, show, tile } = await screen(t);
  await show("question", ask("single"));
  await p.evaluate("window.silent = true");
  await tile("Rome").click();
  assert.equal(await tile("Paris").isDisabled(), true);
  // The Wi-Fi is gone, and the wait is over.
  await p.evaluate("window.reply(new Error('timeout'))");
  await p.getByText("No response. Check Wi-Fi and try again.").waitFor();
  assert.equal(await tile("Rome").isDisabled(), false);
});

test("the clock follows the host, whatever the phone's own clock says", async (t) => {
  const { p, show } = await screen(t);
  for (const off of [-3_600_000, 0, 3_600_000]) {
    const serverTime = Date.now() + off;
    const deadline = serverTime + 30_000;
    await show("question", { ...ask("single"), serverTime, deadline });
    const left = parseInt(await p.locator(".live-clock").innerText());
    assert.ok(left >= 28 && left <= 30, `${left} s with ${off} ms`);
  }
});

test("the shared screen shows the answers but takes none", async (t) => {
  const { p, show } = await screen(t);
  await show("question", ask("single"), true);
  assert.equal(await p.locator(".vote-tile").count(), 4);
  assert.equal(await p.locator("button.vote-tile").count(), 0);
  await show("question", ask("text", { options: [] }), true);
  assert.equal(await p.getByLabel("Your answer").count(), 0);
  assert.equal(await p.getByRole("button", { name: "Submit" }).count(), 0);
});

test("the results count the votes of each answer and draw them to scale", async (t) => {
  const { p, show } = await screen(t);
  const votes = [[0], [1], [1], [1]].map((answer, i) => ({
    name: "P" + i,
    answer,
    points: answer[0] ? 1000 : 0,
  }));
  const round = { results: votes, participants: 5 };
  await show("results", { ...ask("single", { correct: [1] }), ...round }, true);
  const bars = await p.locator(".live-bar").evaluateAll((rows) => {
    // The bars grow. Measure them when they are done.
    document.getAnimations().forEach((animation) => animation.finish());
    return rows.map((row) => {
      const share =
        row.querySelector("i")!.getBoundingClientRect().width /
        row.getBoundingClientRect().width;
      return [
        row.querySelector("span")!.textContent,
        row.querySelector("b")!.textContent,
        Math.round(share * 100),
      ];
    });
  });
  assert.deepEqual(bars, [
    ["Rome", "1", 25],
    ["Paris", "3", 75],
    ["London", "0", 0],
    ["Oslo", "0", 0],
  ]);
  await show("results", {
    ...ask("order", { correct: [2, 0, 3, 1] }),
    results: [],
  });
  assert.deepEqual(await p.locator(".live-bar").allInnerTexts(), [
    "#1\nLondon",
    "#2\nRome",
    "#3\nOslo",
    "#4\nParis",
  ]);
});

test("someone who came late did not skip the question", async (t) => {
  const { p, show } = await screen(t);
  const round = { ...ask("single", { correct: [1] }), results: [] };
  await show("results", { ...round, participants: 7 });
  await p.getByText("No answer · 0 points").waitFor();
  await show("results", { ...round, participants: 8 });
  await p.getByText("Skipped · 0 points").waitFor();
});

test("the loading screen counts the screens that are still missing", async (t) => {
  const { p, show } = await screen(t);
  for (const [waiting, text] of [
    [3, "Waiting for 3 screens."],
    [1, "Waiting for 1 screen."],
  ] as const) {
    await show("loading", { waiting, question: undefined }, true);
    await p.getByText(text).waitFor();
  }
});

test("a phone celebrates its own answer only, and the lock counts who answered", async (t) => {
  const { p, show } = await screen(t);
  const results = [
    { name: "Eric", answer: [1], points: 900, elapsedMs: 2_000 },
    { name: "Flo", answer: [1], points: 800, elapsedMs: 4_000 },
    // Wrong, and as fast as the fastest.
    { name: "Mimi", answer: [0], points: 0, elapsedMs: 2_000 },
  ];
  const ranks = [
    { name: "Eric", score: 900, movement: 3 },
    { name: "Flo", score: 800, movement: 1 },
    { name: "Mimi", score: 0, movement: -2 },
  ];
  const photos = options.map((o) => ({ ...o, image }));
  const question = ask("picture", { options: photos, correct: [1] });
  const round = { ...question, results, ranks, participants: 4, count: 3 };
  await show("locked", round, true);
  await p.getByText("3 of 4 answered").waitFor();
  await show("spotlight", round);
  await p.locator(".reveal-stage.mood-oops").waitFor();
  assert.equal(await p.locator(".owl-sparks").count(), 0);
  await show("spotlight", { ...round, me: ranks[0] });
  await p.locator(".reveal-stage.mood-happy").waitFor();
  assert.equal(await p.locator(".owl-sparks").count(), 1);
  await show("spotlight", round, true);
  await p.locator(".stage-copy h1 img, .stage-copy h1 canvas").waitFor();
  const kudos = await p.locator(".round-badges").innerText();
  assert.match(kudos, /Fastest · Eric · 2.00 s/);
  assert.match(kudos, /Eric · Up 3 places/);
});

test("text for screen readers takes no place on the screen", async (t) => {
  const { p, show } = await screen(t);
  const results = [{ name: "Mimi", answer: [1], points: 900 }];
  await show("spotlight", { ...ask("single", { correct: [1] }), results });
  const box = await p.locator(".visually-hidden").first().boundingBox();
  assert.ok(box!.width <= 1 && box!.height <= 1);
});

test("a player gets an animal, can change it and joins with it", async (t) => {
  const { p } = await screen(t);
  await p.evaluate("window.calls=[];window.tv(null,{},false)");
  const group = p.getByRole("group", { name: "Your animal" });
  const choices = group.getByRole("radio");
  assert.equal(await choices.count(), 12);
  assert.equal(await group.getByRole("radio", { checked: true }).count(), 1);
  for (const box of await group
    .locator("label")
    .evaluateAll((all) =>
      all.map((el) => el.getBoundingClientRect().toJSON()),
    )) {
    assert.ok(box.width >= 44 && box.height >= 44, "room for a finger");
    assert.ok(box.left >= 0 && box.right <= 360);
  }
  const frog = p.getByRole("radio", { name: "Frog", exact: true });
  await group.locator("label").filter({ has: frog }).click();
  assert.ok(await frog.isChecked());
  await frog.press("ArrowRight");
  assert.ok(await group.getByRole("radio", { name: "Hare" }).isChecked());
  await p.getByLabel("Nickname").fill("Mimi");
  await p.getByRole("button", { name: "Join game" }).click();
  const [{ params }] =
    await p.evaluate<{ params: { animal: string } }[]>("window.calls");
  assert.equal(params.animal, "hare");
  // The first try got no reply. The next one is from the same player.
  await p.evaluate("window.fire('disconnect');window.fire('connect')");
  const calls = await p.evaluate<{ params: object }[]>("window.calls");
  assert.deepEqual(calls[1].params, params);
});

const zoo = [
  { name: "Mimi", score: 900, animal: "fox", movement: 2 },
  { name: "Eric", score: 500, animal: "bat", movement: -1 },
  { name: "Flo", score: 400, animal: "frog", movement: -1 },
  { name: "Kit", score: 300, animal: "moth" },
  { name: "Jess", score: 200 },
  { name: "Sam", score: 100, animal: "unicorn" },
];

test("animals stand beside the names, and a name is read once and without them", async (t) => {
  const { p, show } = await screen(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  const question = {
    type: "single",
    prompt: "Capital of France?",
    options: [{ text: "Paris" }, { text: "Rome" }],
    correct: [0],
  };
  const results = [{ name: "Mimi", answer: [0], points: 900, elapsedMs: 2000 }];
  const patch = { ranks: zoo, question, results, participants: 6, count: 1 };
  for (const [phase, counts] of Object.entries({
    lobby: { ".live-roster": 4 },
    spotlight: { ".round-badges": 2 },
    results: { ".live-board": 4 },
    finished: { ".live-podium": 3, ".live-board ol": 1 },
  })) {
    await show(phase, patch, true);
    for (const [place, count] of Object.entries(counts))
      assert.equal(await p.locator(place + " .critter").count(), count, place);
    const heard = await p.locator("main").ariaSnapshot();
    assert.doesNotMatch(heard, /fox|bat\b|frog|moth|unicorn/i, phase);
    assert.ok(await p.evaluate(() => document.body.scrollHeight <= 720));
  }
  await show("results", { ...patch, me: zoo[0] }, false);
  assert.equal(await p.locator("header .critter").count(), 1);
  assert.match(await p.locator("header").innerText(), /Mimi/);
});

test("a full board of long names keeps its places beside the animals", async (t) => {
  const { p, show } = await screen(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  const ranks = Array.from({ length: 20 }, (_, i) => ({
    name: "Wandering Raccoon No " + (10 + i),
    score: 98_000 - i * 1000,
    animal: "raccoon",
    movement: i % 3,
  }));
  await show("finished", { ranks }, true);
  assert.equal(await p.locator(".live-podium .critter").count(), 3);
  assert.equal(await p.locator(".live-board li").count(), 17);
  assert.ok(await p.evaluate(() => document.body.scrollHeight <= 720));
  await show("results", { ranks }, true);
  const rows = p.locator(".live-board li");
  assert.equal(await rows.count(), 20);
  assert.ok(await p.evaluate(() => document.body.scrollHeight <= 720));
  for (const { row, picture, end } of await rows.evaluateAll((all) =>
    all.map((li) => ({
      row: li.getBoundingClientRect().toJSON(),
      picture: li.querySelector(".critter")!.getBoundingClientRect().toJSON(),
      end: li.textContent!,
    })),
  )) {
    assert.ok(picture.width >= 18 && picture.height >= 18, "large enough");
    assert.ok(picture.top >= row.top - 1 && picture.bottom <= row.bottom + 1);
    assert.match(end, /No \d\d/);
  }
});
