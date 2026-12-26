import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser, type Page } from "playwright";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import type { Quiz } from "../src/types.ts";
import { click, draft, evening, question, wheelTo } from "./evening.ts";

// The library, studying and reports, on the real server.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const pick = (page: Page, title: string) =>
  page.locator(".pack").filter({ hasText: title }).click();
const photo = (page: Page) =>
  page.getByRole("img", { name: "Question", exact: true });

test("a quiz is deleted only after a yes", async (t) => {
  const { api, open } = await evening(t, browser, draft());
  const page = await open();
  const titles = async () =>
    (await api("library")).quizzes.map((q: Quiz) => q.title);
  await pick(page, "Draft");
  for (const yes of [false, true]) {
    page.once("dialog", (dialog) => {
      assert.match(dialog.message(), /Delete “Draft”/);
      void (yes ? dialog.accept() : dialog.dismiss());
    });
    await page.getByRole("button", { name: /^Delete/ }).click();
    if (yes)
      await page
        .locator(".pack")
        .filter({ hasText: "Draft" })
        .waitFor({ state: "detached" });
    assert.equal((await titles()).includes("Draft"), !yes);
  }
});

test("the photos of a question have a name in practice, in an assignment and in its report", async (t) => {
  const options = [
    { text: "", image },
    { text: "", image },
  ];
  const quiz = draft({
    questions: [question({ type: "picture", image, options })],
  });
  // The right answer, shown again under its name.
  const answer = (page: Page) =>
    page.locator("img.sample").and(page.getByAltText("Picture A"));
  const { open } = await evening(t, browser, quiz);
  const page = await open();
  await pick(page, "Draft");
  await click(page, "Practice");
  await photo(page).waitFor();
  await page.locator(".vote-tile").first().click();
  await page.getByRole("heading", { name: "Correct!" }).waitFor();
  await answer(page).waitFor();
  await click(page, "Library");
  await click(page, "Flashcards");
  await photo(page).waitFor();
  await click(page, "Show answer");
  await page.getByRole("heading", { name: "Answer", exact: true }).waitFor();
  await answer(page).waitFor();
  await click(page, "Library");
  await click(page, "Assign");
  const link = await page.locator(".network div").innerText();
  const phone = await open("/" + new URL(link).search);
  await photo(phone).waitFor();
  await phone.locator(".vote-tile").first().click();
  await phone.getByText(/^Answer saved for submission/).waitFor();
  assert.equal(
    await phone.getByRole("heading", { name: "Correct!" }).count(),
    0,
  );
  const submit = phone.getByRole("button", { name: "Submit assignment" });
  assert.equal(await submit.isDisabled(), true, "nobody knows whose it is");
  await phone.getByLabel("Your name").fill("Alex");
  await submit.click();
  await phone.getByText("1000 points").waitFor();
  await click(page, "Reports");
  await page.locator("details details summary, details .stats").first().click();
  await photo(page).first().waitFor();
});

test("several words go through practice, an assignment and its report", async (t) => {
  const cloud = question({ type: "cloud", options: [], correct: [], words: 3 });
  const quiz = draft({ questions: [cloud, question()] });
  const { open } = await evening(t, browser, quiz);
  const page = await open();
  async function type(phone: typeof page, ...words: string[]) {
    for (const word of words) {
      await phone.getByRole("textbox", { name: "Your word" }).fill(word);
      await phone.keyboard.press("Enter");
    }
    await click(phone, "Submit");
  }
  await pick(page, "Draft");
  await click(page, "Practice");
  await type(page, "Mint", "Tea");
  await page.getByRole("heading", { name: "Open vote" }).waitFor();
  await click(page, "Next");
  await page.locator(".vote-tile").first().click();
  await page.getByText("+1000 pts").waitFor();
  await click(page, "Library");
  await click(page, "Assign");
  const link = await page.locator(".network div").innerText();
  const phone = await open("/" + new URL(link).search);
  await phone.getByLabel("Your name").fill("Alex");
  await type(phone, "Mint", "Tea", "Ice");
  await phone
    .getByText("Answer saved for submission · Mint + Tea + Ice")
    .waitFor();
  await click(phone, "Next");
  await phone.locator(".vote-tile").first().click();
  await click(phone, "Submit assignment");
  await phone.getByText("1000 points").waitFor();
  await click(page, "Reports");
  await page.getByText("1 vote · 0 skipped").click();
  await page.getByText("Alex · Mint + Tea + Ice").waitFor();
});

test("a closed assignment takes no more answers", async (t) => {
  const { open, api } = await evening(t, browser, draft());
  const page = await open();
  await pick(page, "Draft");
  await click(page, "Assign");
  const link = await page.locator(".network div").innerText();
  const phone = await open("/" + new URL(link).search);
  await phone.getByLabel("Your name").fill("Alex");
  await phone.locator(".vote-tile").first().click();
  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: /^Close/ }).click();
  await page
    .getByRole("button", { name: /^Close/ })
    .waitFor({ state: "detached" });
  await click(phone, "Submit assignment");
  await phone.getByText("Assignment closed.").waitFor();
  assert.equal((await api("library")).reports.length, 0);
});

test("a report gives tied players the same place", async (t) => {
  const quiz = draft({ samePoints: true });
  const { host, player, open } = await evening(t, browser, quiz);
  const { page, pin } = await host("Draft");
  const phones = [];
  for (const name of ["Ari", "Bo", "Cy"]) phones.push(await player(pin, name));
  await page.getByText("3 joined").waitFor();
  await click(page, "Start quiz");
  for (const [i, phone] of phones.entries())
    await phone
      .locator("button.vote-tile")
      .nth(i ? 0 : 1)
      .click();
  await page.getByText("3 / 3 answered").waitFor();
  await click(page, "Reveal answers");
  await click(page, "Show podium");
  await page.getByText("Final scores").waitFor();
  const reports = await open("/", 1280);
  await click(reports, "Reports");
  const rows = reports.locator("details ol li");
  await rows.first().waitFor();
  const places = await rows.evaluateAll((items) =>
    items.map((li) => (li as HTMLLIElement).value),
  );
  assert.deepEqual(places, [1, 1, 3]);
});

test("a host who starts a second game finds the way to the first", async (t) => {
  const { host, open, player } = await evening(t, browser, draft());
  // This page was open before the game began, so it does not know of it.
  const other = await open("/", 1280);
  const { pin } = await host("Draft");
  await pick(other, "Draft");
  await click(other, "Start game");
  await other.getByText("A game is already running.").waitFor();
  await other.getByRole("button", { name: /^Resume game/ }).click();
  await player(pin, "Ari");
  await other.getByText("1 joined").waitFor();
});

test("a player who typed the PIN is still in the game after a reload", async (t) => {
  const { host, open } = await evening(t, browser, draft());
  const { page, pin } = await host("Draft");
  const phone = await open("/?pin=");
  await phone.getByLabel("Game PIN").fill(pin);
  await phone.getByLabel("Nickname").fill("Ari");
  await click(phone, "Join game");
  await phone.getByText("You're in!").waitFor();
  await phone.reload();
  await phone.getByText("You're in!").waitFor();
  await page.getByText("1 joined").waitFor();
});

test("phones on a network without WebSockets get in as well", async (t) => {
  const { host, open } = await evening(t, browser, draft());
  const { page, pin } = await host("Draft");
  for (const [i, end] of ["onerror", "onclose"].entries()) {
    const phone = await open("/?pin=" + pin);
    await phone.addInitScript((end) => {
      // A proxy can refuse the upgrade, or just close it without an error.
      class Refused extends EventTarget {
        constructor() {
          super();
          setTimeout(() => (this as any)[end]?.(new Event(end.slice(2))));
        }
        close() {}
      }
      Object.assign(window, { WebSocket: Refused });
    }, end);
    await phone.reload();
    await phone.getByLabel("Nickname").fill("Player " + i);
    await click(phone, "Join game");
    await page.getByText(`${i + 1} joined`).waitFor();
  }
});

test("the lobby's code can be scanned from the sofa and keeps the chosen network", async (t) => {
  const { open } = await evening(t, browser, draft());
  const page = await open("/", 1280);
  const network = { addresses: ["10.0.0.2", "192.168.1.4"], port: 3000 };
  await page.route("**/api/network", (route) =>
    route.fulfill({ json: network }),
  );
  await pick(page, "Draft");
  await click(page, "Start game");
  const choice = page.getByLabel("Network address");
  await choice.selectOption("192.168.1.4");
  const code = page.getByAltText("Scan QR code");
  const read = async () => {
    const { data, width, height } = PNG.sync.read(await code.screenshot());
    return jsQR(new Uint8ClampedArray(data), width, height)?.data;
  };
  await page.waitForFunction(() =>
    document.querySelector(".network div")!.textContent!.includes("192."),
  );
  assert.match((await read())!, /^http:\/\/192\.168\.1\.4:3000\/\?pin=\d{6}$/);
  // A phone reads about ten times the width of a code away.
  const { width, height } = (await code.boundingBox())!;
  assert.ok(width >= 200 && Math.abs(width - height) < 2);
  await page.reload();
  await page.getByRole("button", { name: /^Resume game/ }).click();
  assert.equal(await choice.inputValue(), "192.168.1.4");
});

test("the last of many quizzes can be reached on a phone and a laptop", async (t) => {
  const { api, open } = await evening(t, browser);
  for (let i = 0; i < 14; i++)
    await api("save", { quiz: draft({ id: "q" + i, title: "Quiz " + i }) });
  for (const [width, height] of [
    [1280, 720],
    [375, 667],
  ]) {
    const page = await open("/", width, height);
    const last = page.locator(".pack").last();
    const title = (await last.innerText()).split("\n")[0];
    await wheelTo(page, page.locator(".shelf"), last);
    await last.click();
    await page.locator(".feature h2", { hasText: title }).waitFor();
  }
});

test("an exported quiz carries its title in the file name", async (t) => {
  const { open } = await evening(t, browser, draft({ title: "Friday trivia" }));
  const page = await open();
  await pick(page, "Friday trivia");
  const downloading = page.waitForEvent("download");
  await click(page, "Export");
  const file = await downloading;
  assert.equal(file.suggestedFilename(), "Friday trivia.json");
});

async function playComparisonGames(
  host: Awaited<ReturnType<typeof evening>>["host"],
  player: Awaited<ReturnType<typeof evening>>["player"],
) {
  for (const [title, name] of [
    ["Friday", "Ari"],
    ["Saturday", "ARI"],
  ]) {
    const { page, pin } = await host(title);
    const phone = await player(pin, name);
    await page.getByText("1 joined").waitFor();
    await click(page, "Start quiz");
    await phone.locator("button.vote-tile").first().click();
    await page.getByText("1 / 1 answered").waitFor();
    await click(page, "Reveal answers");
    await click(page, "Show podium");
    await page.getByText("Final scores").waitFor();
    await click(page, "Finish");
  }
}

async function checkCombinedDownload(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    click(page, "Download combined standings (CSV)"),
  ]);
  assert.equal(
    download.suggestedFilename(),
    "quiz-night-combined-standings.csv",
  );
  const stream = await download.createReadStream();
  const csv = await new Response(stream as unknown as BodyInit).text();
  assert.match(csv, /1,"ARI",1000,1000,2,2000/);
}

test("selected game reports combine on a phone and export the same totals", async (t) => {
  const { host, player, open, api } = await evening(
    t,
    browser,
    draft({ title: "Friday", samePoints: true }),
    draft({ id: "b", title: "Saturday", samePoints: true }),
  );
  await playComparisonGames(host, player);
  const task = await api("assign", { id: "a" });
  await api("submit", { id: task.id, name: "Ari", answers: [[0]] });
  const before = (await api("library")).reports;
  const page = await open();
  await click(page, "Reports");
  await page.getByText("Compare reports", { exact: true }).click();
  const combine = page.getByRole("button", { name: "Combine standings" });
  assert.equal(await combine.isDisabled(), true);
  assert.equal(
    await page.getByRole("checkbox", { name: /^Assignment · Friday/ }).count(),
    0,
  );
  await page.getByRole("checkbox", { name: /^Friday ·/ }).check();
  assert.equal(await combine.isDisabled(), true);
  await page.getByRole("checkbox", { name: /^Saturday ·/ }).check();
  await combine.click();
  const row = page
    .getByRole("table", { name: "Combined standings" })
    .locator("tbody tr");
  assert.deepEqual(await row.locator("th, td").allTextContents(), [
    "1",
    "ARI",
    "1000",
    "1000",
    "2",
    "2000",
  ]);
  await checkCombinedDownload(page);
  await page.getByRole("checkbox", { name: "Include assignments" }).check();
  await page.getByRole("checkbox", { name: /^Assignment · Friday/ }).check();
  await combine.click();
  assert.deepEqual(await row.locator("td").allTextContents(), [
    "1",
    "1000",
    "1000",
    "1000",
    "3",
    "3000",
  ]);
  assert.deepEqual((await api("library")).reports, before);
});
