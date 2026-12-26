import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser, type Page } from "playwright";
import { click, draft, evening, question } from "./evening.ts";
import { confirmDialog } from "./dialog.ts";

// A host's buttons on the shared screen, played with real phones' pages.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

test("after a question the host ends with a podium, or closes without saving", async (t) => {
  const quiz = draft({ questions: [question(), question()] });
  const { api, host, player } = await evening(t, browser, quiz);
  for (const choice of ["Close without saving", "Show podium"]) {
    const { page, pin } = await host("Draft");
    const phone = await player(pin, "Ari");
    await page.getByText("1 joined").waitFor();
    await click(page, "Start quiz");
    await phone.locator("button.vote-tile").first().click();
    await click(page, "Reveal answers");
    await page.locator(".live-results").waitFor();
    await click(page, "End game");
    const dialog = page.getByRole("dialog", { name: "End the game" });
    await dialog.waitFor();
    // Escape and the last button both leave the game as it was.
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await click(page, "End game");
    await click(page, "Keep playing");
    await dialog.waitFor({ state: "hidden" });
    assert.equal((await api("library")).reports.length, 0);
    await click(page, "End game");
    await click(page, choice);
    if (choice === "Show podium") {
      for (const screen of [page, phone])
        await screen.getByText("Final scores").waitFor();
      await click(page, "Finish");
    }
    await page.getByRole("heading", { name: "My quizzes" }).waitFor();
    await phone.getByText("The host closed this game.").waitFor();
  }
  const { reports } = await api("library");
  assert.equal(reports.length, 1);
  const { rounds } = await api("report", { id: reports[0].id });
  assert.equal(rounds.length, 1);
});

test("a co-host on a phone removes a player, who joins again under a new name", async (t) => {
  const { api, open, host, player } = await evening(t, browser, draft());
  const { page, pin } = await host("Draft");
  const phone = await player(pin, "Silly");
  await player(pin, "Bo");
  await page.getByText("2 joined").waitFor();
  // A paired device opens the running game from its library.
  const { key } = await api("pair");
  const cohost = await open("/#pair=" + key);
  await click(cohost, "Resume game " + pin);
  await cohost.getByText("2 joined").waitFor();
  const name = cohost.getByRole("button", { name: "Remove Silly" });
  assert.equal(await cohost.evaluate(() => document.body.scrollWidth), 375);
  const message = "Remove Silly? They can join again with a new name.";
  await confirmDialog(cohost, message, false, () => name.click());
  await name.waitFor();
  assert.equal(await page.getByText("2 joined").count(), 1);
  await confirmDialog(cohost, message, true, () => name.click());
  await page.getByText("1 joined").waitFor();
  await phone.getByText("The host removed you.").waitFor();
  // Neither a new connection nor a reload brings the old name back.
  await phone.reload();
  await phone.getByLabel("Nickname").fill("Ari");
  await click(phone, "Join game");
  await phone.getByText("2 joined").waitFor();
  await page.getByRole("button", { name: "Remove Ari" }).waitFor();
  assert.equal(await phone.getByRole("button").count(), 0);
});

test("a host closes the door and opens it again without disturbing the phones", async (t) => {
  const quiz = draft({ questions: [question(), question()] });
  const { host, player } = await evening(t, browser, quiz);
  const { page, pin } = await host("Draft");
  const ari = await player(pin, "Ari");
  await page.getByText("1 joined").waitFor();
  const door = page.getByLabel("New players can join");
  // The box shows what the server has decided.
  await door.click();
  await page.locator(".door input:not(:checked)").waitFor();
  const bo = await player(pin, "Bo");
  await bo.getByText("The host does not let in any new players").waitFor();
  await click(page, "Start quiz");
  await ari.locator("button.vote-tile").first().waitFor();
  assert.equal(await door.isChecked(), false);
  // Someone who has joined can still come back.
  await ari.reload();
  await ari.locator("button.vote-tile").first().waitFor();
  assert.equal(await ari.getByLabel("New players can join").count(), 0);
  await door.click();
  await page.locator(".door input:checked").waitFor();
  await click(bo, "Join game");
  await bo.locator("button.vote-tile").first().waitFor();
  await page.getByText("0 / 2 answered").waitFor();
});

test("a host starts a mixed game, and the choice is off for the next quiz", async (t) => {
  const questions = Array.from({ length: 30 }, (_, i) =>
    question({ prompt: "Question " + i }),
  );
  const { open } = await evening(
    t,
    browser,
    draft({ questions }),
    draft({ id: "b", title: "Other" }),
  );
  const page = await open("/", 1280);
  const started: object[] = [];
  page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      const [, sent] = String(payload).match(/\["start",(\{.*?\})\]/) ?? [];
      if (sent) started.push(JSON.parse(sent));
    }),
  );
  await page.reload();
  const pick = (title: string) =>
    page.locator(".pack").filter({ hasText: title }).click();
  const mix = page.getByLabel("Mix the questions and answers");
  const untimed = page.getByLabel("No time limit");
  for (const choice of [mix, untimed]) {
    await pick("Draft");
    assert.equal(await choice.isChecked(), false);
    await choice.check();
    await pick("Other");
    assert.equal(await choice.isChecked(), false);
  }
  for (const mixed of [true, false]) {
    await pick("Draft");
    await mix.setChecked(mixed);
    await untimed.setChecked(!mixed);
    await click(page, "Start game");
    const lobby = page.getByText("0 joined");
    await lobby.waitFor();
    const message = "Close the game for everyone?";
    if (mixed) {
      await confirmDialog(page, message, false, () => click(page, "End game"));
      await lobby.waitFor();
    }
    await confirmDialog(page, message, true, () => click(page, "End game"));
    await page.getByRole("heading", { name: "My quizzes" }).waitFor();
  }
  assert.deepEqual(started, [
    { id: "a", mix: true, untimed: false },
    { id: "a", mix: false, untimed: true },
  ]);
});

test("practice mixes an ordering question, and flashcards show the right order", async (t) => {
  const texts = ["One", "Two", "Three", "Four"];
  const options = texts.map((text) => ({ text }));
  const ordering = question({ type: "order", options, correct: [0, 1, 2, 3] });
  const { open } = await evening(t, browser, draft({ questions: [ordering] }));
  const page = await open();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Practice");
  const tiles = page.locator(".vote-tile span");
  const shown = await tiles.allInnerTexts();
  assert.notDeepEqual(shown, texts);
  for (const text of texts)
    await page.locator(".vote-tile").filter({ hasText: text }).click();
  await click(page, "Submit");
  await page.getByText("+1000 pts").waitFor();
  await page.getByText("One → Two → Three → Four").waitFor();
  await click(page, "Library");
  await click(page, "Flashcards");
  await click(page, "Show answer");
  await page.getByText("One → Two → Three → Four").waitFor();
});

test("a golden question with a photo is announced, then asked with its pictures", async (t) => {
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const quiz = draft({ questions: [question({ golden: true, image })] });
  const { host, player, open } = await evening(t, browser, quiz);
  const { page, pin } = await host("Draft");
  const phone = await player(pin, "Ari");
  await page.getByText("1 joined").waitFor();
  await click(page, "Start quiz");
  const screens = [page, phone];
  await Promise.all(
    screens.map((p) => p.getByText("Worth twice as much!").waitFor()),
  );
  await phone.locator("button.vote-tile").first().waitFor();
  for (const p of screens) {
    await p.getByText("Golden question").waitFor();
    // The announcement must not lose the picture that was loaded before it.
    const src = await p.getByAltText("Question").getAttribute("src");
    assert.match(src!, /^data:image\//);
  }
  await phone.locator("button.vote-tile").first().click();
  await click(page, "Reveal answers");
  await phone.locator(".live-results").waitFor();
  const outcome = await phone.locator(".live-summary strong").innerText();
  const points = Number(outcome.match(/\+(\d+) points/)![1]);
  assert.ok(points > 1500 && points <= 2000, outcome);
  const alone = await open();
  await alone.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(alone, "Practice");
  await alone.getByText("Worth twice as much").waitFor();
  await alone.locator(".vote-tile").first().click();
  await alone.getByText("+2000 pts").waitFor();
});

test("a game without a time limit shows no clock and ends each question by itself", async (t) => {
  const quick = question({ seconds: 5 });
  const quiz = draft({ questions: [quick, quick] });
  const { open, player } = await evening(t, browser, quiz);
  const page = await open("/", 1280);
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await page.getByLabel("No time limit").check();
  await click(page, "Start game");
  await page.getByText("No time limit. Same points for everyone.").waitFor();
  const ticket = await page.locator(".live-ticket strong").innerText();
  const pin = ticket.replace(/\D/g, "");
  const ari = await player(pin, "Ari");
  const bo = await player(pin, "Bo");
  await page.getByText("2 joined").waitFor();
  await click(page, "Start quiz");
  for (const screen of [page, ari]) {
    await screen.getByText("0 / 2 answered").waitFor();
    assert.equal(await screen.locator(".live-clock").count(), 0);
  }
  await ari.locator("button.vote-tile").nth(0).click();
  await page.getByText("1 / 2 answered").waitFor();
  await bo.locator("button.vote-tile").nth(1).click();
  // Nobody is left to wait for, so no host has to reveal the answers.
  await ari.getByText("Correct · +1000 points").waitFor();
  await bo.getByText("Wrong · 0 points").waitFor();
  await click(page, "Next question");
  await ari.locator("button.vote-tile").nth(0).click();
  await click(page, "Reveal answers");
  await click(page, "Show podium");
  await ari.getByText("2,000 pts").waitFor();
});

test("secret standings show each round's points but no total or place until the podium", async (t) => {
  const quiz = draft({
    secret: true,
    samePoints: true,
    questions: [question(), question()],
  });
  const { host, player } = await evening(t, browser, quiz);
  const { page, pin } = await host("Draft");
  const ari = await player(pin, "Ari");
  const bo = await player(pin, "Bo");
  await page.getByText("2 joined").waitFor();
  await page.getByText("The standings are secret until the podium.").waitFor();
  const heard = /#\d|\d+ pts|Leaderboard|place|2,?000/;
  await click(page, "Start quiz");
  for (let round = 0; round < 2; round++) {
    await ari.locator("button.vote-tile").nth(0).click();
    await bo.locator("button.vote-tile").nth(1).click();
    await page.getByText("2 / 2 answered").waitFor();
    await click(page, "Reveal answers");
    await ari.locator("[data-phase=spotlight]").waitFor();
    assert.doesNotMatch(await ari.locator("main").innerText(), heard);
    for (const screen of [page, ari, bo]) {
      await screen.locator(".live-results").waitFor();
      const text = await screen.locator("main").innerText();
      assert.doesNotMatch(text, heard);
      assert.match(text, /1 correct · 1 wrong · 0 skipped/);
      assert.match(text, /secret until the podium/);
      assert.equal(await screen.locator(".live-board").count(), 0);
    }
    await ari.getByText("Correct · +1000 points").waitFor();
    await bo.getByText("Wrong · 0 points").waitFor();
    await click(page, round ? "Show podium" : "Next question");
  }
  for (const screen of [page, ari, bo]) {
    await screen.getByText("Final scores").waitFor();
    const podium = await screen.locator(".live-podium").innerText();
    assert.match(podium, /Ari\s+2,000/);
  }
  await ari.getByText("2,000 pts").waitFor();
});

test("a player who has no idea gets a name, and another one when it is taken", async (t) => {
  const { host, player, open } = await evening(t, browser, draft());
  const { page, pin } = await host("Draft");
  const phone = await open("/?pin=" + pin);
  const name = phone.getByLabel("Nickname");
  await click(phone, "Suggest a name");
  const first = await name.inputValue();
  assert.match(first, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
  // Suggesting is not joining, and the taken name gives the usual message.
  await player(pin, first);
  await page.getByText("1 joined").waitFor();
  await click(phone, "Join game");
  await phone.getByText("That name is taken").waitFor();
  await click(phone, "Suggest a name");
  const second = await name.inputValue();
  assert.notEqual(second, first);
  assert.equal(await phone.getByText("That name is taken").count(), 0);
  assert.equal(await phone.evaluate(() => document.body.scrollWidth), 375);
  await click(phone, "Join game");
  await page.getByText("2 joined").waitFor();
  await page.getByRole("button", { name: "Remove " + second }).waitFor();
});

test("the shared screen goes full screen and back without losing its place", async (t) => {
  const { host, player } = await evening(t, browser, draft());
  const { page, pin } = await host("Draft");
  const phone = await player(pin, "Ari");
  await page.getByText("1 joined").waitFor();
  const isFull = () => page.evaluate(() => !!document.fullscreenElement);
  await click(page, "Full screen");
  await page.getByRole("button", { name: "Leave full screen" }).waitFor();
  assert.equal(await isFull(), true);
  await click(page, "Start quiz");
  await phone.locator("button.vote-tile").first().waitFor();
  await page.getByText("0 / 1 answered").waitFor();
  assert.equal(await isFull(), true);
  await click(page, "Leave full screen");
  await page.getByRole("button", { name: "Full screen" }).waitFor();
  assert.equal(await isFull(), false);
  await click(page, "Full screen");
  await page.getByRole("button", { name: "Leave full screen" }).waitFor();
  // Leaves without the button, as Esc does.
  await page.evaluate(() => document.exitFullscreen());
  await page
    .getByRole("button", { name: "Full screen", exact: true })
    .waitFor();
  await page.getByText("0 / 1 answered").waitFor();
  assert.equal(
    await phone.getByRole("button", { name: /full screen/i }).count(),
    0,
  );
});

test("a browser without full screen shows no button for it", async (t) => {
  const { open } = await evening(t, browser, draft());
  const page = await open("/", 1280);
  await page.addInitScript(() =>
    Object.defineProperty(document, "fullscreenEnabled", { value: false }),
  );
  await page.reload();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Start game");
  await page.getByText("0 joined").waitFor();
  assert.equal(
    await page.getByRole("button", { name: /full screen/i }).count(),
    0,
  );
});

test("a host who plays along on a phone gets from the lobby to the podium in two clicks", async (t) => {
  const { api, host, player } = await evening(t, browser, draft());
  const { page, pin } = await host("Draft");
  const phone = await player(pin, "Host");
  await page.getByText("1 joined").waitFor();
  const pace = page.getByLabel("Next question");
  assert.equal(await pace.inputValue(), "0");
  await pace.selectOption("By itself after 5 seconds");
  await page.locator(".pace select:enabled").waitFor();
  assert.equal(await pace.inputValue(), "5");
  await click(page, "Start quiz");
  // The only player has answered, so the question ends without a click.
  await phone.locator("button.vote-tile").first().click();
  await page.getByText(/Podium in \d s/).waitFor();
  await click(page, "Pause");
  await page.getByText("Paused").waitFor();
  await click(page, "Continue");
  await page.getByText(/Podium in \d s/).waitFor();
  for (const screen of [page, phone])
    await screen.getByText("Final scores").waitFor();
  assert.equal((await api("library")).reports.length, 1);
});

// A phone for each answer to one typed question, up to the results.
async function typedResults(
  t: TestContext,
  type: "cloud" | "text",
  ...answers: (string | string[])[]
) {
  const typed = question({
    type,
    prompt: "Who wrote the ninth symphony?",
    options: [],
    correct: type === "text" ? "Beethoven" : [],
    ...(answers.some(Array.isArray) && { words: 3 }),
  });
  const quiz = draft({ samePoints: true, questions: [typed] });
  const game = await evening(t, browser, quiz);
  const { page, pin } = await game.host("Draft");
  const phones: Page[] = [];
  for (const i of answers.keys())
    phones.push(await game.player(pin, ["Ari", "Bo", "Cy"][i]));
  await page.getByText(answers.length + " joined").waitFor();
  await click(page, "Start quiz");
  for (const [i, phone] of phones.entries()) {
    for (const word of [answers[i]].flat()) {
      await phone.locator("input").fill(word);
      if (Array.isArray(answers[i])) await click(phone, "Add");
    }
    await click(phone, "Submit");
  }
  await page
    .getByText(`${answers.length} / ${answers.length} answered`)
    .waitFor();
  await click(page, "Reveal answers");
  return { ...game, page, phones };
}

test("a host approves a typed answer on the results, and takes it back", async (t) => {
  const { page, phones, open, api } = await typedResults(
    t,
    "text",
    "Bethoven",
    "Beethoven",
    "bethoven",
  );
  const chip = page.getByRole("button", {
    name: "bethoven ×2, count as right",
  });
  await chip.waitFor();
  const [ari, bo] = phones;
  await ari.getByText("Wrong · 0 points").waitFor();
  await page.getByText("1 correct · 2 wrong · 0 skipped").waitFor();
  assert.equal(await chip.getAttribute("aria-pressed"), "false");
  // Once with the keyboard, without losing the place on the page.
  await page.locator(".live-cloud button:not([aria-disabled])").waitFor();
  await chip.focus();
  await page.keyboard.press("Enter");
  await ari.getByText("Correct · +1000 points").waitFor();
  await page.getByText("3 correct · 0 wrong · 0 skipped").waitFor();
  await page
    .locator(".live-cloud [aria-pressed=true]:not([aria-disabled])")
    .waitFor();
  await page.keyboard.press("Enter");
  await ari.getByText("Wrong · 0 points").waitFor();
  await chip.click();
  await ari.getByText("Correct · +1000 points").waitFor();
  // The right answer has no button, and a phone has none at all.
  assert.equal(await page.locator(".live-cloud button").count(), 1);
  for (const phone of [ari, bo]) {
    await phone.locator(".live-cloud").waitFor();
    assert.equal(await phone.locator(".live-cloud button").count(), 0);
    assert.equal(await phone.getByText(/count it as right/).count(), 0);
  }
  await click(page, "Show podium");
  await ari.getByText("1,000 pts").waitFor();
  const { reports } = await api("library");
  assert.deepEqual(
    reports[0].ranks.map((r: { score: number }) => r.score),
    [1000, 1000, 1000],
  );
  const reading = await open("/", 1280);
  await click(reading, "Reports");
  await reading.getByText(/3 votes · 3 correct · 0 wrong/).click();
  await reading.getByText(/Ari · Bethoven · 1000 pts/).waitFor();
});

test("a host gets through a whole game with the Enter key", async (t) => {
  const quiz = draft({ questions: [question(), question()] });
  const { host, player } = await evening(t, browser, quiz);
  const { page, pin } = await host("Draft");
  const phone = await player(pin, "Ari");
  await page.getByText("1 joined").waitFor();
  const focused = page.locator("button:focus:not([aria-disabled])");
  await page.getByRole("button", { name: "Start quiz" }).focus();
  for (const [press, then] of [
    ["Start quiz", "0 / 1 answered"],
    ["Reveal answers", "1 skipped"],
    ["Next question", "2 / 2"],
    ["Reveal answers", "1 skipped"],
    ["Show podium", "Final scores"],
    ["Finish", "My quizzes"],
  ]) {
    await focused.filter({ hasText: press }).waitFor();
    await page.keyboard.press("Enter");
    await page.getByText(then).first().waitFor();
  }
  await phone.getByText("The host closed this game.").waitFor();
});

test("pausing and the lobby's choices keep the keyboard's place", async (t) => {
  const { host, player } = await evening(t, browser, draft());
  const { page, pin } = await host("Draft");
  const phone = await player(pin, "Ari");
  await page.getByText("1 joined").waitFor();
  const door = page.getByLabel("New players can join");
  await door.focus();
  for (const closed of [true, false]) {
    await page.keyboard.press("Space");
    await page
      .locator(`.door input${closed ? ":not(:checked)" : ":checked"}`)
      .waitFor();
    assert.equal(
      await door.evaluate((e) => e === document.activeElement),
      true,
    );
  }
  await page.getByLabel("Next question").selectOption("60");
  await click(page, "Start quiz");
  await phone.locator("button.vote-tile").first().click();
  const focused = page.locator("button:focus:not([aria-disabled])");
  await page.getByRole("button", { name: "Pause" }).focus();
  for (const name of ["Pause", "Continue", "Pause"]) {
    await focused.filter({ hasText: name }).waitFor();
    await page.keyboard.press("Enter");
  }
  await page.getByText("Paused").waitFor();
});

test("a start that fails keeps what the host had chosen", async (t) => {
  const { host, open } = await evening(t, browser, draft());
  const page = await open("/", 1280);
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  const choices = ["Mix the questions and answers", "No time limit"];
  for (const name of choices) await page.getByLabel(name).check();
  await host("Draft");
  await click(page, "Start game");
  await page.getByText("A game is already running.").waitFor();
  for (const name of choices)
    assert.equal(await page.getByLabel(name).isChecked(), true, name);
});

test("only hosts can hide and restore cloud words", async (t) => {
  const {
    page,
    phones: [phone],
  } = await typedResults(t, "cloud", ["Mint", "Lime"], "mint", "Tea");
  const chip = page.getByRole("button", { name: "Hide mint ×2" });
  const mint = phone.getByText("mint ×2");
  // Hiding words takes nobody out of the round. The words tell when a screen
  // has the new results, which bring its summary along.
  async function everyoneAnswered(words: "visible" | "detached") {
    for (const [screen, word] of [
      [page, chip],
      [phone, mint],
    ] as const) {
      await word.waitFor({ state: words });
      assert.equal(
        await screen.locator(".live-summary p").innerText(),
        "3 responses · 0 skipped",
      );
    }
  }
  await everyoneAnswered("visible");
  assert.equal(await phone.locator(".live-cloud button").count(), 0);
  await chip.click();
  await everyoneAnswered("detached");
  await phone.getByText("tea ×1").waitFor();
  // The other word of the same player stays.
  await phone.getByText("lime ×1").waitFor();
  await page.getByRole("button", { name: "Show all", exact: true }).click();
  await everyoneAnswered("visible");
});
