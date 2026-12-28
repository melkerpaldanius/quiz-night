// Captures the screenshots in docs/screens from the built app, with sample data
// in a temporary folder. Run npm run build first, then npm run screens.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright";
import QRCode from "qrcode";
import { launch } from "../src/server.ts";
import { starters } from "../src/starter.ts";
import { soundUrl, wav } from "../test/sound.ts";
import { rounds } from "./rehearsal.mjs";

const folder = new URL("../docs/screens/", import.meta.url).pathname;
const file = (name) => join(folder, name + ".png");
const options = (...texts) => texts.map((text) => ({ text }));
const mascot = rounds.find(({ question }) => question.type === "picture");
const party = {
  id: "party",
  title: "Friday night trivia",
  theme: "#3156d3",
  music: false,
  questions: [
    {
      type: "single",
      prompt: "Which city sits on two continents?",
      options: options("Lisbon", "Istanbul", "Jakarta", "Cairo"),
      correct: [1],
      seconds: 20,
    },
    { ...mascot.question, seconds: 45 },
    {
      type: "title",
      prompt: "Round 2: Snacks",
      text: "Fill your glass first.\nWe start again at 21.15.",
      image: mascot.question.image,
      options: [],
      correct: [],
      seconds: 20,
    },
    {
      type: "popular",
      prompt: "Which is the best snack for a quiz night?",
      options: options("Popcorn", "Crisps", "Sweets", "Pizza"),
      correct: [],
      seconds: 20,
    },
    {
      type: "single",
      prompt: "How many hearts does an octopus have?",
      options: options("1", "3", "2", "4"),
      correct: [1],
      golden: true,
      seconds: 20,
      meme: {
        image: mascot.question.image,
        text: "Three hearts, and I still forgot your birthday.",
        motion: "pop",
      },
    },
  ],
};

// A round of its own, so that the other pictures keep their numbers.
const tunes = {
  id: "tunes",
  title: "Name that tune",
  theme: "#3156d3",
  music: false,
  questions: [
    {
      type: "single",
      prompt: "Which instrument is playing?",
      options: options("Clarinet", "Cello", "Tuning fork", "Harp"),
      correct: [2],
      seconds: 30,
      clip: soundUrl("wav", wav(60)),
    },
  ],
};

const dinner = {
  ...tunes,
  id: "dinner",
  title: "After dinner",
  theme: "#8a3b12",
  questions: [
    {
      type: "ratings",
      prompt: "How was the dinner?",
      options: options("Toast", "Salmon", "Cheese", "Apple pie"),
      correct: [],
      seconds: 60,
    },
  ],
};

// Played apart from the party, so that its pictures stay as they are.
const outing = {
  ...party,
  id: "outing",
  title: "Plans for the summer",
  questions: [
    {
      type: "favorites",
      prompt: "Where should we go together next summer?",
      options: options("Cabin", "City trip", "Beach", "Hiking"),
      correct: [],
      seconds: 60,
    },
  ],
};

const data = mkdtempSync(join(tmpdir(), "quiz-screens-"));
const server = await launch(data, 0);
const browser = await chromium.launch({ channel: "chrome" });
const demoCode = await QRCode.toDataURL("https://example.com/quiz-night", {
  margin: 1,
  width: 440,
});

async function open(path, width, height) {
  const page = await browser.newPage({
    viewport: { width, height },
    locale: "en-GB",
    timezoneId: "Europe/Stockholm",
  });
  await page.route("**/api/network", (route) =>
    route.fulfill({ json: { addresses: ["192.168.1.20"], port: 3000 } }),
  );
  await page.goto(server.url + path);
  return page;
}
const click = (page, name) =>
  page.getByRole("button", { name, exact: true }).click();

// Codes in the pictures lead nowhere, and game PINs stay hidden.
async function shoot(page, { full = false, animations = "disabled" } = {}) {
  await page.evaluate((code) => {
    scrollTo(0, 0);
    for (const img of document.querySelectorAll(".network img")) {
      img.src = code;
      img.nextElementSibling.textContent = "Demo code";
    }
  }, demoCode);
  const pins = [
    page.locator(".live-ticket > div:last-child strong"),
    page.locator(".live footer > span:first-child"),
  ];
  return page.screenshot({
    fullPage: full,
    // Shows how a movement ends, unless the movement is the point.
    animations,
    mask: pins,
    maskColor: "#80a5a0",
  });
}

// The shared screen with a phone beside it.
async function pair(name, host, phone, animations) {
  const shots = [shoot(host, { animations }), shoot(phone, { animations })];
  const [tv, small] = await Promise.all(shots);
  const width = host.viewportSize().width + 16 + phone.viewportSize().width;
  const page = await browser.newPage({
    viewport: { width, height: 750 },
  });
  const image = (png) =>
    `<img src="data:image/png;base64,${png.toString("base64")}">`;
  await page.setContent(
    `<style>body{margin:0;display:flex;gap:16px;align-items:center;background:#f1f6ef}</style>${image(tv)}${image(small)}`,
  );
  await page.screenshot({ path: file(name) });
  await page.close();
}

async function captureEditor(host) {
  const save = async (name) =>
    writeFileSync(file(name), await shoot(host, { full: true }));
  await host.locator(".pack").filter({ hasText: "Around the world" }).click();
  await save("library");
  await click(host, "Duplicate quiz");
  await host.getByLabel("Quiz title").fill("Friday night geography");
  await host.getByLabel("Seconds").fill("30");
  await host.getByLabel("Golden question").check();
  await save("editor");
  await host.getByLabel("Seconds").fill("20");
  await host.getByRole("button", { name: /^2\. / }).click();
  await host.getByLabel("Answer 2", { exact: true }).fill("");
  await click(host, "Save quiz");
  await host.getByRole("alert").waitFor();
  await save("save-error");
  host.once("dialog", (dialog) => dialog.accept());
  await click(host, "Cancel");
  await click(host, "Create quiz");
  await save("create");
  await click(host, "Paste quiz");
  await host
    .getByLabel("Paste questions")
    .fill(
      'Which notice mentions evacuation?\tAll entrances remain open\t"\n* Exit by the stairs\nThe lifts are closed\n"',
    );
  await click(host, "Insert questions");
  await host
    .getByRole("status")
    .filter({ hasText: "fits both formats" })
    .waitFor();
  await save("import");
  await click(host, "Local AI");
  await host.getByLabel("Topic").fill("Planets in our solar system");
  await save("generator");
  await click(host, "Add from another quiz");
  const picker = host.getByLabel("Quiz to add from");
  await picker.selectOption(party.title);
  await host.locator(".qe-picks input").nth(1).check();
  await host.locator(".qe-picks input").nth(4).check();
  await save("pick");
  await click(host, "Cancel");
}

const settle = (page) => page.waitForTimeout(1300);
const inPhase = (page, phase) =>
  page.locator(`[data-phase=${phase}]`).waitFor();

// Everyone answers with the place of a button, one after the other.
async function answer(host, phones, places) {
  await inPhase(host, "question");
  for (const [i, place] of places.entries()) {
    const tile = phones[i].locator("button.vote-tile").nth(place);
    await tile.click();
    await phones[i].locator(".receipt").waitFor();
  }
}
async function capturePhase(host, phone, phase, name) {
  await Promise.all([inPhase(host, phase), inPhase(phone, phase)]);
  await pair(name, host, phone);
}

async function reveal(host, phone, name) {
  // Register both phase captures before the timed sequence starts. Composing
  // the suspense image can take longer than the wait for the reveal.
  const captures = [];
  if (name === "reveal")
    captures.push(capturePhase(host, phone, "locked", "suspense"));
  if (name) captures.push(capturePhase(host, phone, "spotlight", name));
  await click(host, "Reveal answers");
  await Promise.all(captures);
  await Promise.all([inPhase(host, "results"), inPhase(phone, "results")]);
}

// Only one game can run at a time. Before the first results, the browser asks
// instead of the app.
async function endGame(host) {
  host.once("dialog", (dialog) => dialog.accept());
  await click(host, "End game");
  const close = host.getByRole("button", { name: "Close without saving" });
  if (await close.isVisible()) await close.click();
  await host.getByRole("heading", { name: "My quizzes" }).waitFor();
}

async function capturePhones(link) {
  const names = ["Ari", "Bo", "Cleo", "Dani"];
  const phones = await Promise.all(names.map(() => open(link, 375, 750)));
  // The page picks an animal by chance, so choose one for the same picture.
  const pets = ["Hedgehog", "Fox", "Frog", "Badger"];
  for (const [i, phone] of phones.entries())
    await phone.getByRole("radio", { name: pets[i] }).check();
  await phones[0].getByLabel("Nickname").fill(names[0]);
  writeFileSync(
    file("join"),
    await phones[0].screenshot({
      mask: [phones[0].getByLabel("Game PIN")],
      maskColor: "#80a5a0",
    }),
  );
  for (const [i, phone] of phones.entries()) {
    await phone.getByLabel("Nickname").fill(names[i]);
    await click(phone, "Join game");
    await phone.getByText(i + 1 + " joined").waitFor();
  }
  return phones;
}

// Holds back the pictures of one phone to show how the others wait.
async function capturePictures(host, ari, bo) {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  await bo.route("**/photos/*", async (route) => {
    await held;
    await route.continue();
  });
  await click(host, "Next question");
  await host.getByText("Waiting for 1 screen.").waitFor();
  writeFileSync(file("loading"), await shoot(host));
  release();
  await ari.locator("button.vote-tile").first().waitFor();
  await pair("pictures", host, ari);
}

async function captureGame(host) {
  await host.locator(".pack").filter({ hasText: party.title }).click();
  await click(host, "Start game");
  const pin = await host.locator(".live-ticket strong").innerText();
  const phones = await capturePhones("/?pin=" + pin.replace(/\D/g, ""));
  const [ari, bo] = phones;
  await host.getByText("4 joined").waitFor();
  await pair("lobby", host, ari);
  await click(host, "Start quiz");
  await ari.locator("button.vote-tile").first().waitFor();
  await pair("question", host, ari);
  await answer(host, phones, [1, 2, 1, 1]);
  await pair("right", ari, bo);
  await reveal(host, ari, "reveal");
  await capturePictures(host, ari, bo);
  await answer(host, phones, [0, 1, 1, 0]);
  await reveal(host, ari);
  await click(host, "Show title card");
  await Promise.all([inPhase(host, "card"), inPhase(ari, "card")]);
  await host.waitForFunction(
    () => document.querySelector(".title-card img").naturalWidth,
  );
  await pair("title-card", host, ari);
  await click(host, "Next question");
  await ari.locator("button.vote-tile").first().waitFor();
  await pair("popular", host, ari);
  await answer(host, phones, [3, 0, 3, 1]);
  await reveal(host, ari);
  await click(host, "Next question");
  await Promise.all([inPhase(host, "golden"), inPhase(ari, "golden")]);
  await settle(host);
  await pair("golden", host, ari);
  await answer(host, phones, [1, 0, 0, 1]);
  await reveal(host, ari);
  await pair("results", host, ari);
  await click(host, "Replay meme");
  await host.locator(".meme[data-playing]").waitFor({ state: "attached" });
  await host.waitForTimeout(2500);
  await pair("meme", host, ari, "allow");
  await click(host, "Show podium");
  await inPhase(ari, "finished");
  await host.waitForTimeout(2600);
  await pair("podium", host, ari);
  await click(host, "Finish");
}

async function captureSound(host) {
  await post("save", { quiz: tunes });
  await click(host, "Library");
  await host.locator(".pack").filter({ hasText: tunes.title }).click();
  await click(host, "Start game");
  const pin = await host.locator(".live-ticket strong").innerText();
  const phone = await open("/?pin=" + pin.replace(/\D/g, ""), 375, 750);
  await phone.getByLabel("Nickname").fill("Ari");
  await click(phone, "Join game");
  await host.getByText("1 joined").waitFor();
  await click(host, "Start quiz");
  await phone.getByText("Listen to the shared screen").waitFor();
  await host.getByRole("button", { name: "Stop sound" }).waitFor();
  await settle(host);
  await pair("sound", host, phone);
  await endGame(host);
}

// The long weekend splits the room, although its average is in the middle.
const stands = {
  Ari: [1, 8, 4],
  Bo: [9, 7, 5],
  Cleo: [0, 9, 3],
  Dani: [10, 9, 6],
  Eli: [1, 6, 4],
  Fia: [9, 8, 4],
};
async function captureEnds() {
  const question = {
    type: "ends",
    prompt: "Where would you rather be?",
    ends: ["Beach", "Mountains"],
    options: options(
      "A long weekend",
      "New Year’s Eve",
      "A week with the kids",
    ),
    correct: [],
    seconds: 60,
  };
  const quiz = {
    ...party,
    id: "ends",
    title: "Holidays",
    questions: [question],
  };
  await post("save", { quiz });
  const host = await open("/", 1280, 720);
  await host.locator(".pack").filter({ hasText: quiz.title }).click();
  await click(host, "Start game");
  const pin = await host.locator(".live-ticket strong").innerText();
  const phones = [];
  for (const name of Object.keys(stands)) {
    const phone = await open("/?pin=" + pin.replace(/\D/g, ""), 375, 750);
    await phone.getByLabel("Nickname").fill(name);
    await phone.getByRole("radio", { name: "Hedgehog" }).check();
    await click(phone, "Join game");
    phones.push(phone);
  }
  await host.getByText(phones.length + " joined").waitFor();
  await click(host, "Start quiz");
  for (const [i, steps] of Object.values(stands).entries()) {
    const sliders = phones[i].getByRole("slider");
    await sliders.first().waitFor();
    for (const [j, step] of steps.entries()) {
      // A step that the mark stands on already would not count as a touch.
      await sliders.nth(j).fill("2");
      await sliders.nth(j).fill(String(step));
    }
    await click(phones[i], "Submit");
    await phones[i].locator(".receipt").waitFor();
  }
  await reveal(host, phones[0]);
  await settle(host);
  await pair("ends", host, phones[0]);
  await endGame(host);
}

async function captureFavorites() {
  await post("save", { quiz: outing });
  const host = await open("/", 1280, 720);
  await host.locator(".pack").filter({ hasText: outing.title }).click();
  await click(host, "Start game");
  const pin = await host.locator(".live-ticket strong").innerText();
  const orders = {
    Ari: ["Cabin", "Beach", "Hiking", "City trip"],
    Bo: ["Beach", "Cabin", "City trip", "Hiking"],
    Cleo: ["Cabin", "Beach", "City trip", "Hiking"],
    Dani: ["Beach", "Cabin", "Hiking", "City trip"],
    Eli: ["Cabin", "City trip", "Beach", "Hiking"],
  };
  const phones = [];
  for (const name of Object.keys(orders)) {
    const phone = await open("/?pin=" + pin.replace(/\D/g, ""), 375, 750);
    await phone.getByLabel("Nickname").fill(name);
    await click(phone, "Join game");
    phones.push(phone);
    await host.getByText(phones.length + " joined").waitFor();
  }
  await click(host, "Start quiz");
  for (const [i, order] of Object.values(orders).entries()) {
    for (const name of order)
      await phones[i].locator("button.vote-tile", { hasText: name }).click();
    await click(phones[i], "Submit");
    await phones[i].locator(".receipt").waitFor();
  }
  await reveal(host, phones[3]);
  await pair("favorites", host, phones[3]);
  await endGame(host);
}

function addSampleReport() {
  const db = new DatabaseSync(join(data, "sessions.sqlite"));
  try {
    db.prepare("INSERT INTO reports(body) VALUES (?)").run(
      JSON.stringify({
        title: "Warm-up trivia",
        date: "2025-01-17T17:00:00Z",
        ranks: [
          { name: "Bo", score: 1720 },
          { name: "Ari", score: 1690 },
          { name: "Dani", score: 810 },
        ],
        rounds: [],
      }),
    );
  } finally {
    db.close();
  }
}

async function captureReports(host) {
  await click(host, "Reports");
  await host.locator(".round-response, .sheet details").first().waitFor();
  await host.locator(".sheet details summary").first().click();
  writeFileSync(file("reports"), await shoot(host, { full: true }));
  await host.getByText("Compare reports", { exact: true }).click();
  for (const title of [party.title, "Warm-up trivia"])
    await host.getByRole("checkbox", { name: new RegExp("^" + title) }).check();
  await click(host, "Combine standings");
  await host.getByRole("region", { name: "Combined standings" }).waitFor();
  await host
    .getByRole("region", { name: "Combined standings" })
    .screenshot({ path: file("combined-standings") });
}

// A game of its own, after everything else, so that the other pictures stay as
// they are. It leaves no report.
async function captureTeams(host) {
  await click(host, "Library");
  await host.locator(".pack").filter({ hasText: party.title }).click();
  await click(host, "Start game");
  const pin = await host.locator(".live-ticket strong").innerText();
  await host.getByRole("combobox", { name: "Teams" }).selectOption("3");
  const guests = [
    ["Ari", "Hedgehog", "Owls"],
    ["Bo", "Fox", "Owls"],
    ["Cleo", "Frog", "Foxes"],
    ["Dani", "Badger", "Foxes"],
    ["Ed", "Wolf", "Foxes"],
    ["Freja", "Cat", "Bats"],
    ["Gustav", "Hare"],
  ];
  const phones = [];
  for (const [i, [name, pet, team]] of guests.entries()) {
    const phone = await open("/?pin=" + pin.replace(/\D/g, ""), 375, 750);
    phones.push(phone);
    await phone.getByRole("radio", { name: pet }).check();
    await phone.getByLabel("Nickname").fill(name);
    await click(phone, "Join game");
    await host.getByText(i + 1 + " joined").waitFor();
    if (!team) continue;
    await phone.getByRole("button", { name: new RegExp("^" + team) }).click();
    await phone.getByText("You are in the " + team).waitFor();
  }
  const [ari] = phones;
  await ari.getByText("7 joined").waitFor();
  await pair("teams", host, ari);
  await click(host, "Start quiz");
  await answer(host, phones, [1, 1, 1, 0, 1, 2, 1]);
  await reveal(host, ari);
  await pair("team-results", host, ari);
  await endGame(host);
}

const post = (action, body) =>
  fetch(server.url + "/api/" + action, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      authorization: "Bearer " + server.secret,
    },
    body: JSON.stringify(body),
  });

// Comes after the reports, because each answer to an assignment adds one.
async function captureConnect(host) {
  const save = async (name) => {
    await host.locator(".network img").waitFor();
    writeFileSync(file(name), await shoot(host, { full: true }));
  };
  await click(host, "Connect");
  await save("connect");
  await click(host, "Pair device");
  await host.getByText("Pair a trusted device").waitFor();
  await save("pair");
  const quiz = "Around the world";
  await click(host, "Library");
  await host.locator(".pack").filter({ hasText: quiz }).click();
  await click(host, "Assign");
  const link = await host.locator(".network div").innerText();
  const id = new URL(link).searchParams.get("task");
  const { questions } = starters.find(({ title }) => title === quiz);
  for (const [name, right] of [
    ["Bo", 14],
    ["Ari", 12],
    ["Cleo", 14],
    ["Dani", 9],
    ["Ari", 15],
  ])
    await post("submit", {
      id,
      name,
      answers: questions.map(({ correct }, i) =>
        i < right ? correct : [(correct[0] + 1) % 2],
      ),
    });
  const year = new Date().getFullYear() + 1;
  await host.getByLabel("Last date").fill(year + "-03-12");
  await host.getByLabel("Time").fill("20:00");
  await click(host, "Save date");
  await host.getByText("4 people have answered.").waitFor();
  await save("assign");
}

// The photo of the sample question, as a file that a host could add.
async function drawSky() {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 750 },
  });
  const sky = readFileSync(new URL("night-sky.svg", import.meta.url), "utf8");
  await page.setContent("<style>body{margin:0}</style>" + sky);
  const png = await page.screenshot();
  await page.close();
  return "data:image/png;base64," + png.toString("base64");
}

// Six people look for the North Star, and two of them pick another one. Both
// numbers are shares of the photo.
const guesses = {
  Ari: [0.58, 0.4],
  Bo: [0.565, 0.375],
  Cleo: [0.6, 0.42],
  Dani: [0.77, 0.23],
  Eli: [0.59, 0.385],
  Fia: [0.47, 0.72],
};
async function captureSpot(host) {
  const question = {
    type: "spot",
    prompt: "Where is the North Star?",
    image: await drawSky(),
    options: [],
    correct: [5808, 3987, 600, 10_000, 6250],
    seconds: 60,
  };
  const quiz = { ...party, id: "stars", title: "Stars", questions: [question] };
  await post("save", { quiz });
  await host.reload();
  await host.locator(".pack").filter({ hasText: quiz.title }).click();
  await click(host, "Start game");
  const pin = await host.locator(".live-ticket strong").innerText();
  const phones = [];
  for (const name of Object.keys(guesses)) {
    const phone = await open("/?pin=" + pin.replace(/\D/g, ""), 375, 750);
    await phone.getByLabel("Nickname").fill(name);
    await phone.getByRole("radio", { name: "Hedgehog" }).check();
    await click(phone, "Join game");
    phones.push(phone);
  }
  await host.getByText(phones.length + " joined").waitFor();
  await click(host, "Start quiz");
  for (const [i, [x, y]] of Object.values(guesses).entries()) {
    // The box has a style once the photo has loaded and given it a shape.
    const photo = phones[i].locator(".spot[style]");
    const { width, height } = await photo.boundingBox();
    await photo.click({ position: { x: x * width, y: y * height } });
    await click(phones[i], "Submit");
    await phones[i].locator(".receipt").waitFor();
  }
  await reveal(host, phones[0], "spot");
  await endGame(host);
}

async function captureRatings(host) {
  await post("save", { quiz: dinner });
  await click(host, "Library");
  await host.locator(".pack").filter({ hasText: dinner.title }).click();
  await click(host, "Start game");
  const pin = await host.locator(".live-ticket strong").innerText();
  // Not everyone eats cheese.
  const ratings = {
    Ari: { Toast: 3, Salmon: 5, "Apple pie": 5 },
    Bo: { Toast: 4, Salmon: 4, Cheese: 4, "Apple pie": 5 },
    Cleo: { Toast: 3, Salmon: 4, "Apple pie": 4 },
    Dani: { Toast: 2, Salmon: 4, Cheese: 5, "Apple pie": 5 },
    Eli: { Toast: 4, Salmon: 5, Cheese: 3, "Apple pie": 4 },
  };
  const phones = [];
  for (const [name, given] of Object.entries(ratings)) {
    const phone = await open("/?pin=" + pin.replace(/\D/g, ""), 375, 750);
    await phone.getByLabel("Nickname").fill(name);
    await click(phone, "Join game");
    phones.push([phone, given]);
  }
  await host.getByText(phones.length + " joined").waitFor();
  await click(host, "Start quiz");
  for (const [phone, given] of phones) {
    for (const [course, mark] of Object.entries(given))
      await click(phone, course + ": " + mark);
    await click(phone, "Submit");
    await phone.locator(".receipt").waitFor();
  }
  const [[ari]] = phones;
  await reveal(host, ari);
  await pair("ratings", host, ari);
  await endGame(host);
}

async function captureWorksheet() {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  const sheet = "../release/Quiz Night/Phone test/Run the check.html";
  await page.setContent(readFileSync(new URL(sheet, import.meta.url), "utf8"));
  await click(page, "Eight phones");
  await page.screenshot({ path: file("guide"), fullPage: true });
}

try {
  addSampleReport();
  await post("save", { quiz: party });
  const host = await open("/", 1280, 720);
  await captureEditor(host);
  await captureGame(host);
  await captureReports(host);
  await captureFavorites();
  await captureEnds();
  await captureConnect(host);
  await captureSpot(host);
  await captureTeams(host);
  await captureSound(await open("/", 1280, 720));
  await captureRatings(await open("/", 1280, 720));
  await captureWorksheet();
} finally {
  await browser.close();
  await server.close();
}
