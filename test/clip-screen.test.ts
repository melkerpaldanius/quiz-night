import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { setup } from "./stage.ts";
import { soundUrl, wav } from "./sound.ts";

// The sound of a question on the shared screen and on phones, with states made
// up by the test. The sounds are real, and Chrome plays them without a speaker.
// Playwright counts as someone who clicks, so a browser that refuses to play is
// in test/clip-live.test.ts.
const short = soundUrl("wav", wav(0.4));
const long = soundUrl("wav", wav(30));
const broken = soundUrl("wav", Buffer.from("RIFF\x04\0\0\0WAVEno sound here"));

const asked = (clip?: string) => ({
  type: "single",
  prompt: "Which song is this?",
  options: [{ text: "Waterloo" }, { text: "Fernando" }],
  correct: [],
  clip,
});

// Writes down each sound that a page starts, each note of the music, and the
// notes that came over a sound.
async function stage(t: TestContext) {
  const page = await setup(t);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    const w = window as any;
    w.plays = [];
    w.notes = 0;
    w.over = 0;
    const { play } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.play = function () {
      w.sound = this;
      w.plays.push(this.src);
      return play.call(this);
    };
    const { start } = OscillatorNode.prototype;
    OscillatorNode.prototype.start = function (when) {
      w.notes++;
      if (w.sound && !w.sound.paused) w.over++;
      return start.call(this, when);
    };
  });
  const show = (phase: string, patch: object = {}, host = true) =>
    page.evaluate(
      ([phase, patch, host]) => (window as any).tv(phase, patch, host),
      [phase, patch, host] as const,
    );
  const read = <T>(what: string) => page.evaluate<T>(what);
  return {
    page,
    show,
    read,
    plays: () => read<number>("plays.length"),
    playing: () => read<boolean>("!!window.sound && !sound.paused"),
    button: (name: string) => page.getByRole("button", { name, exact: true }),
  };
}
type Stage = Awaited<ReturnType<typeof stage>>;

// The host presses Start quiz, and from then on this screen makes the sound.
async function start({ show, button }: Stage, patch: object = {}) {
  await show("lobby", patch);
  await button("Start quiz").click();
}

test("a sound plays once when its question opens, and the music waits for it", async (t) => {
  const s = await stage(t);
  const { page, show, read, plays, button } = s;
  await start(s, { music: true });
  await page.waitForFunction("notes > 0");
  const open = { music: true, question: asked(short) };
  await show("question", open);
  await button("Stop sound").waitFor();
  assert.deepEqual(await read("plays"), [short]);
  const before = await read<number>("notes");
  await button("Play sound again").waitFor();
  // The music of the lobby has stopped, and that of the question starts now.
  await page.waitForFunction((n) => (window as any).notes > n + 1, before);
  // A vote sends the question again.
  await show("question", { ...open, count: 1 });
  assert.equal(await plays(), 1);
  await button("Play sound again").click();
  assert.equal(await plays(), 2);
  await button("Play sound again").waitFor();
  await show("question", { ...open, index: 1 });
  assert.equal(await plays(), 3, "the next question has the same sound");
  await button("Play sound again").waitFor();
  assert.equal(await read("over"), 0, "music over the sound");
});

test("a sound stops with the voting, and the host can play it on the results", async (t) => {
  const s = await stage(t);
  const { show, plays, playing, button } = s;
  await start(s);
  const question = asked(long);
  await show("question", { question });
  await button("Stop sound").waitFor();
  assert.equal(await playing(), true);
  await show("locked", { question });
  assert.equal(await playing(), false);
  const results = { question: { ...question, correct: [0] }, results: [] };
  await show("results", results);
  assert.equal(await plays(), 1, "not by itself");
  await button("Play sound").click();
  await button("Stop sound").waitFor();
  assert.equal(await playing(), true);
  await show("question", { question: asked(), index: 1 });
  assert.equal(await playing(), false);
  assert.equal(await button("Play sound").count(), 0);
  await show("question", { question, index: 2 });
  await button("Stop sound").click();
  assert.equal(await playing(), false);
  await button("Play sound again").waitFor();
  assert.equal(await plays(), 3);
});

test("only the screen where a host pressed Start or Next plays by itself", async (t) => {
  const s = await stage(t);
  const { page, show, plays, button } = s;
  await show("question", { question: asked(short) });
  assert.equal(await plays(), 0);
  assert.equal(await page.getByRole("alert").count(), 0);
  // The host wants the sound here after all.
  await button("Play sound").click();
  await button("Play sound again").waitFor();
  await show("question", { question: asked(short), index: 1 });
  await button("Stop sound").waitFor();
  assert.equal(await plays(), 2);
});

test("a second host screen plays no music while the first one plays the sound", async (t) => {
  const s = await stage(t);
  const { page, show, read, plays, button } = s;
  // Counts within one step, because the lobby has a new note at any moment.
  const notesOf = (question: object, index: number) =>
    page.evaluate(
      ([question, index]) => {
        const w = window as any;
        const before = w.notes;
        w.tv("question", { music: true, question, index }, true);
        return w.notes - before;
      },
      [question, index] as const,
    );
  await show("lobby", { music: true });
  await page.mouse.click(5, 5);
  await page.waitForFunction("notes > 0");
  assert.equal(await notesOf(asked(short), 0), 0, "over the sound elsewhere");
  assert.equal(await plays(), 0);
  assert.equal(await notesOf(asked(), 1), 1, "a question without a sound");
  assert.equal(await notesOf(asked(short), 2), 0);
  // Now this screen has the sound, and knows when it has ended.
  await button("Play sound").click();
  await button("Play sound again").waitFor();
  const before = await read<number>("notes");
  await page.waitForFunction((n) => (window as any).notes > n, before);
  assert.equal(await read("over"), 0);
});

test("a phone says where to listen, and has nothing to play", async (t) => {
  const { page, show, plays } = await stage(t);
  await page.setViewportSize({ width: 360, height: 640 });
  const me = { name: "Mimi", score: 100 };
  const hint = page.getByText("Listen to the shared screen");
  await show("loading", { listen: true, pictures: [], me }, false);
  await page.getByText("Get ready to listen").waitFor();
  await show("question", { listen: true, question: asked(), me }, false);
  await hint.waitFor();
  assert.equal(await plays(), 0);
  assert.equal(await page.getByRole("button", { name: /sound/ }).count(), 0);
  assert.equal(await page.getByRole("slider").count(), 0);
  await show("question", { question: asked(), index: 1, me }, false);
  assert.equal(await hint.count(), 0);
});

test("the shared screen says what it is loading", async (t) => {
  const { page, show } = await stage(t);
  const title = page.getByRole("heading", { level: 1 });
  const loading = { waiting: 1, listen: true };
  await show("loading", { ...loading, pictures: [], clip: "/photos/x" });
  assert.equal(await title.innerText(), "Loading the sound…");
  await page.getByText("You can start anyway.").waitFor();
  await show("loading", { ...loading, pictures: ["/a"], clip: "/photos/x" });
  assert.equal(await title.innerText(), "Loading pictures and sound…");
  await show("loading", { pictures: ["/a"], waiting: 1 });
  assert.equal(await title.innerText(), "Loading pictures…");
});

test("a sound that cannot be played is reported, and the game goes on with its music", async (t) => {
  const s = await stage(t);
  const { page, show, read, button } = s;
  await start(s, { music: true });
  await show("question", { music: true, question: asked(broken) });
  const alert = page.getByRole("alert");
  await alert.filter({ hasText: "The sound could not be played" }).waitFor();
  const before = await read<number>("notes");
  await page.waitForFunction((n) => (window as any).notes > n, before);
  await button("Reveal answers").waitFor();
  await alert.getByRole("button", { name: "Try again" }).click();
  await alert.filter({ hasText: "The sound could not be played" }).waitFor();
  await show("question", { question: asked(short), index: 1 });
  await button("Play sound again").waitFor();
  assert.equal(await alert.count(), 0);
});

test("a playback error stays visible when the browser goes on to the end", async (t) => {
  const s = await stage(t);
  const { page, show, button } = s;
  await start(s);
  await show("question", { question: asked(long) });
  await page.waitForFunction("window.sound && sound.currentTime > 0");
  const fire = (type: string) =>
    page.evaluate((type) => {
      (window as any).sound.dispatchEvent(new Event(type));
    }, type);
  const alert = page.getByRole("alert");
  await fire("error");
  await alert.filter({ hasText: "The sound could not be played" }).waitFor();
  // Firefox sends ended after a failure in its audio output.
  await fire("ended");
  await alert.getByRole("button", { name: "Try again" }).click();
  await button("Stop sound").waitFor();
  assert.equal(await alert.count(), 0);
});

test("a pause before playback starts allows replay without a warning", async (t) => {
  const s = await stage(t);
  const { page, show, button } = s;
  await start(s);
  await page.evaluate(() => {
    const { play } = HTMLMediaElement.prototype;
    HTMLMediaElement.prototype.play = () => {
      HTMLMediaElement.prototype.play = play;
      return Promise.reject(new DOMException("Playback paused", "AbortError"));
    };
  });
  await show("question", { question: asked(long) });
  const alert = page.getByRole("alert");
  const replay = button("Play sound again");
  await replay.or(alert).waitFor();
  assert.equal(await alert.count(), 0, "a pause is a normal end to playback");
  await replay.click();
  await button("Stop sound").waitFor();
});

test("the volume and the mute button work on the sound, also on the next one", async (t) => {
  const s = await stage(t);
  const { page, show, read } = s;
  await start(s);
  await show("question", { question: asked(long) });
  const volume = page.getByRole("slider", { name: "Sound volume" });
  assert.equal(await volume.inputValue(), "100");
  await volume.fill("30");
  assert.equal(await read("sound.volume"), 0.3);
  await page.getByRole("button", { name: "Mute sound clip" }).click();
  assert.equal(await read("sound.muted"), true);
  await page.getByRole("button", { name: "Enable sound clip" }).click();
  assert.equal(await read("sound.muted"), false);
  await show("question", { question: asked(long), index: 1 });
  assert.equal(await read("sound.volume"), 0.3);
});

test("reading aloud waits for the sound, and starts over when it was interrupted", async (t) => {
  const s = await stage(t);
  const { page, show, read, button } = s;
  await page.evaluate(() => {
    const w = window as any;
    w.spoken = [];
    const voice = { voiceURI: "en", lang: "en", name: "Anna" };
    Object.defineProperty(window, "speechSynthesis", {
      value: Object.assign(new EventTarget(), {
        getVoices: () => [{ ...voice, localService: true }],
        speak: (line: any) => w.spoken.push((w.line = line).text),
        cancel: () => w.spoken.push("(stop)"),
      }),
    });
    w.SpeechSynthesisUtterance = function (this: any, text: string) {
      this.text = text;
    };
  });
  await show("lobby", { music: true });
  await page.getByLabel("Read aloud").selectOption("en");
  await button("Start quiz").click();
  await show("question", { music: true, question: asked(short) });
  assert.deepEqual(await read("spoken"), []);
  await page.waitForFunction("spoken.length === 1");
  assert.deepEqual(await read("spoken"), ["Which song is this?"]);
  await button("Play sound again").click();
  assert.deepEqual((await read<string[]>("spoken")).slice(1), ["(stop)"]);
  await page.waitForFunction("spoken.length === 3");
  await read("[line, 1, 2, 3].forEach(() => line.onend())");
  assert.deepEqual((await read<string[]>("spoken")).slice(2), [
    "Which song is this?",
    "Waterloo",
    "Fernando",
  ]);
  await page.waitForFunction("notes > 0");
  // Everyone has heard the question, so only the sound comes back.
  await button("Play sound again").click();
  await button("Play sound again").waitFor();
  await show("question", { music: true, question: asked(short), count: 1 });
  assert.equal(await read("spoken.length"), 5);
});

test("the sound's buttons fit every screen of a host", async (t) => {
  const s = await stage(t);
  const { page, show, button } = s;
  await start(s);
  const question = asked(long);
  for (const [width, height] of [
    [1280, 720],
    [800, 600],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await show("question", { question, music: true });
    await button("Stop sound").waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
    const { y, height: tall } = (await button("Reveal answers").boundingBox())!;
    assert.ok(y + tall <= height, "the next step is out of view");
    await fits(page);
  }
});

async function fits(page: Page) {
  const small = await page
    .locator(".clip-controls :is(button, input)")
    .evaluateAll((all) =>
      all
        .map((el) => el.getBoundingClientRect())
        .filter(({ height }) => height < 40),
    );
  assert.deepEqual(small, [], "too small to touch");
}
