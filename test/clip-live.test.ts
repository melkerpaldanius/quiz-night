import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { blank } from "../src/quiz.ts";
import type { Quiz } from "../src/types.ts";
import { click, draft, evening, question } from "./evening.ts";
import { mp3, soundUrl, wav } from "./sound.ts";

// A sound on its way from a file to the shared screen, on the real server.
let browser: Browser;
before(async () => {
  // Chrome's own rule, said out loud: a page makes no sound before a click.
  browser = await chromium.launch({
    channel: "chrome",
    args: ["--autoplay-policy=document-user-activation-required"],
  });
});
after(async () => browser?.close());

const secret = Buffer.from("Waterloo by ABBA");
const tune = wav(0.4, 440, [["LIST", secret]]);
const clip = soundUrl("wav", wav(0.4));
const long = soundUrl("wav", wav(60));
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const played = async (page: Page) => {
  await button(page, "Play sound").click();
  await button(page, "Stop sound").waitFor();
  await button(page, "Play sound").waitFor();
  assert.equal(await page.getByText("could not play").count(), 0);
};
// Lets a file go over a button, as someone does who drags it there.
async function drop(
  page: Page,
  name: string,
  { bytes = [], size }: { bytes?: number[]; size?: number },
) {
  const dataTransfer = await page.evaluateHandle(
    ({ bytes, size }) => {
      const content = new Uint8Array(size ?? bytes.length);
      content.set(bytes);
      const data = new DataTransfer();
      data.items.add(new File([content], "Waterloo.mp3"));
      return data;
    },
    { bytes, size },
  );
  await button(page, name).dispatchEvent("drop", { dataTransfer });
}
const edit = async (page: Page, title = "Draft") => {
  await page.locator(".pack").filter({ hasText: title }).click();
  await click(page, "Edit quiz");
};
const save = async (page: Page) => {
  await click(page, "Save quiz");
  await page.getByRole("heading", { name: "My quizzes" }).waitFor();
};

test("a host adds a sound, and a file that does not work leaves it as it was", async (t) => {
  const { api, open } = await evening(t, browser, draft());
  const page = await open();
  let validators = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/quiz-file.js") validators++;
  });
  const saved = async (): Promise<Quiz> =>
    (await api("quiz", { id: "a" })).quiz;
  const choose = (name: string, buffer: Buffer, mimeType = "") =>
    page
      .getByLabel("Sound clip", { exact: true })
      .setInputFiles({ name, mimeType, buffer });
  const complaint = page.getByRole("alert");
  await edit(page);
  await page.getByText("up to 1 MB").waitFor();
  await choose("Waterloo.ogg", Buffer.from("OggS and more"), "audio/ogg");
  await complaint.filter({ hasText: "MP3, M4A, AAC, WAV or FLAC" }).waitFor();
  assert.equal(await button(page, "Play sound").count(), 0);
  await choose("Waterloo.wav", tune, "audio/x-wav");
  await played(page);
  assert.equal(await complaint.count(), 0);
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  const large = Buffer.concat([wav(0.4), Buffer.alloc(1024 * 1024)]);
  for (const [buffer, reason] of [
    [large, /1 MB.*This one is 1\.1 MB/],
    [Buffer.from("ID3\x04\0\0\0\0\0\0This is no song"), /cannot be played/],
    [Buffer.alloc(0), /MP3, M4A, AAC, WAV or FLAC/],
  ] as const) {
    await choose("Waterloo.mp3", buffer, "audio/mpeg");
    await complaint.filter({ hasText: reason }).waitFor();
  }
  // Far too large to read at all.
  await drop(page, "Replace sound clip", { size: 40 * 1024 * 1024 });
  await complaint.filter({ hasText: "This one is 40.0 MB" }).waitFor();
  await played(page);
  assert.equal(validators, 0, "adding or playing a clip needs no quiz schema");
  await save(page);
  assert.equal(validators, 1, "saving loads the quiz schema on demand");
  const { questions } = await saved();
  const sound = questions[0].clip!;
  assert.equal(sound.length, soundUrl("wav", tune).length);
  const kept = Buffer.from(sound.split(",")[1], "base64");
  assert.ok(!kept.includes(secret), "the title is gone");
  assert.ok(!JSON.stringify(questions).includes("Waterloo"), "and the name");
  await edit(page);
  await click(page, "Remove sound clip");
  assert.equal(await button(page, "Play sound").count(), 0);
  await save(page);
  assert.deepEqual(await saved(), draft());
});

test("a sound can be dropped, copied with its question and taken along in a file", async (t) => {
  const { api, open } = await evening(t, browser, draft());
  const page = await open();
  await edit(page);
  await drop(page, "Add sound clip", { bytes: [...mp3(20)] });
  await button(page, "Play sound").waitFor();
  await click(page, "Duplicate question");
  await button(page, "Play sound").waitFor();
  await save(page);
  const downloading = page.waitForEvent("download");
  await click(page, "Export");
  const file = readFileSync(await (await downloading).path());
  await click(page, "Import or paste");
  await page.getByLabel("Import quiz", { exact: true }).setInputFiles({
    name: "quiz.json",
    mimeType: "application/json",
    buffer: file,
  });
  await button(page, "Play sound").waitFor();
  await save(page);
  const { quizzes } = await api("library");
  const copies = quizzes.filter((q: Quiz) => q.title === "Draft");
  assert.equal(copies.length, 2);
  for (const { id } of copies) {
    const { questions } = (await api("quiz", { id })).quiz as Quiz;
    assert.equal(questions.length, 2);
    for (const q of questions)
      assert.equal(q.clip, soundUrl("mpeg", mp3(20)), "byte for byte");
  }
});

const songs = draft({
  questions: [
    question({ prompt: "Which song?", clip: long, seconds: 60 }),
    question({ ...blank("title"), prompt: "Round 2: Short ones" }),
    question({ prompt: "And this one?", clip }),
  ],
});

test("the shared screen has the sound before the question, and a reload does not lose it", async (t) => {
  const { host, player } = await evening(t, browser, songs);
  const { page, pin } = await host("Draft");
  const phone = await player(pin, "Ari");
  const loaded: string[] = [];
  phone.on("request", (r) => loaded.push("phone " + r.url()));
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/photos/*", async (route) => {
    loaded.push("screen");
    await held;
    await route.continue();
  });
  await page.getByText("1 joined").waitFor();
  await click(page, "Start quiz");
  await page.getByText("Loading the sound…").waitFor();
  await page.getByText("Waiting for 1 screen.").waitFor();
  await phone.getByText("Get ready to listen…").waitFor();
  release();
  await phone.getByText("Listen to the shared screen").waitFor();
  await button(page, "Stop sound").waitFor();
  assert.deepEqual(loaded, ["screen"]);
  await page.getByRole("slider", { name: "Sound volume" }).fill("40");
  await page.reload();
  await click(page, "Resume game " + pin);
  await button(page, "Stop sound").waitFor();
  assert.equal(await page.getByRole("alert").count(), 0);
  const volume = page.getByRole("slider", { name: "Sound volume" });
  assert.equal(await volume.inputValue(), "40");

  await phone.locator("button.vote-tile").first().click();
  await click(page, "Reveal answers");
  await click(page, "Show title card");
  await phone.getByText("Round 2: Short ones").waitFor();
  await page.getByText("Round 2: Short ones").waitFor();
  assert.equal(await page.getByRole("button", { name: /sound/ }).count(), 0);
  await click(page, "Next question");
  await phone.getByText("And this one?").waitFor();
  await button(page, "Play sound again").waitFor();
  assert.ok(!loaded.some((entry) => entry.includes("photos")), "on a phone");
});

test("a browser that wants a click first says so, with a button that plays the sound", async (t) => {
  const { host, open, player } = await evening(t, browser, songs);
  const { page: first, pin } = await host("Draft");
  const phone = await player(pin, "Ari");
  await first.getByText("1 joined").waitFor();
  await click(first, "Start quiz");
  await phone.locator("button.vote-tile").first().waitFor();
  // The same tab after a reload. The page itself returns to the game, because
  // Playwright's clicks and questions count as those of a person.
  const page = await open("/", 1280);
  await page.addInitScript((pin) => {
    sessionStorage.setItem("sound-screen", pin);
    new MutationObserver(() => {
      const all = [...document.querySelectorAll("button")];
      all.find((b) => b.textContent?.startsWith("Resume game"))?.click();
      const alert = document.querySelector("[role=alert]");
      if (alert?.textContent?.includes("held back")) console.log("refused");
    }).observe(document, { childList: true, subtree: true });
  }, pin);
  const refused = page.waitForEvent("console", (m) => m.text() === "refused");
  await page.goto(page.url(), { waitUntil: "commit" });
  await refused;
  const alert = page.getByRole("alert");
  await alert.getByRole("button", { name: "Play sound" }).click();
  await button(page, "Stop sound").waitFor();
  assert.equal(await alert.count(), 0);
});

test("a sound that does not arrive holds up nobody, and the host can try again", async (t) => {
  const { host, player } = await evening(t, browser, songs);
  const { page, pin } = await host("Draft");
  const phone = await player(pin, "Ari");
  await page.getByText("1 joined").waitFor();
  await page.route("**/photos/*", (route) => route.abort());
  await click(page, "Start quiz");
  await phone.locator("button.vote-tile").first().waitFor();
  const alert = page.getByRole("alert");
  await alert.filter({ hasText: "The sound could not be played" }).waitFor();
  await page.unroute("**/photos/*");
  await alert.getByRole("button", { name: "Try again" }).click();
  await button(page, "Stop sound").waitFor();
  await phone.locator("button.vote-tile").first().waitFor();
  await phone.locator("button.vote-tile").first().click();
  await phone.locator(".receipt").waitFor();
});

test("alone on a device, a sound plays only with its button", async (t) => {
  const quiz = draft({ questions: [question({ clip }), question()] });
  const { api, open } = await evening(t, browser, quiz);
  const { id } = await api("assign", { id: "a" });
  const page = await open();
  await page.addInitScript(() => {
    const { play } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.play = function () {
      (window as any).plays = ((window as any).plays ?? 0) + 1;
      return play.call(this);
    };
  });
  const plays = () => page.evaluate(() => (window as any).plays ?? 0);
  for (const mode of ["Practice", "Flashcards", "Assignment"]) {
    if (mode === "Assignment") await page.goto(page.url() + "?task=" + id);
    else {
      await page.goto(new URL("/", page.url()).href);
      await page.locator(".pack").filter({ hasText: "Draft" }).click();
      await click(page, mode);
    }
    await button(page, "Play sound").waitFor();
    assert.equal(await plays(), 0, mode);
    await played(page);
    assert.equal(await plays(), 1, mode);
    if (mode === "Assignment") await page.getByLabel("Your name").fill("Sam");
    if (mode === "Flashcards") await click(page, "Show answer");
    else await page.locator("button.vote-tile").first().click();
    // The room is over, but the sound may still be heard beside the answer.
    await button(page, "Play sound").waitFor();
    await click(page, "Next");
    assert.equal(await button(page, "Play sound").count(), 0, mode);
  }
  await page.locator("button.vote-tile").first().click();
  await click(page, "Submit assignment");
  await page.getByRole("heading", { name: "Submitted" }).waitFor();
  const desk = await open("/", 1280);
  await click(desk, "Reports");
  await desk.locator(".sheet details summary").first().click();
  await played(desk);
  assert.equal(await button(desk, "Play sound").count(), 1);
});
