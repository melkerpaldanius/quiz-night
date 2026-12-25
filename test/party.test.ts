import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Page } from "playwright";
import { launch } from "../src/server.ts";
import { parsePaste } from "../src/quiz.ts";

const record = process.env.QUIZ_VIDEO;
const click = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).click();

async function saveQuiz(app: Awaited<ReturnType<typeof launch>>) {
  const quiz = {
    title: "Friday trivia",
    id: "streak-test",
    theme: "#5937dc",
    music: true,
    questions: parsePaste(`Which city is in Finland?
Oslo
* Helsinki
Stockholm
Tallinn

Which planet is closest to the Sun?
Venus
Mars
* Mercury
Earth

How many hearts does an octopus have?
One
Two
* Three
Four`),
  };
  const response = await fetch(app.url + "/api/save", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      authorization: "Bearer " + app.secret,
    },
    body: JSON.stringify({ quiz }),
  });
  assert.ok(response.ok);
}

async function startParty(t: test.TestContext) {
  const app = await launch(mkdtempSync(join(tmpdir(), "quiz-streak-")), 0);
  t.after(() => app.close());
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const logs: string[] = [];
  async function page(width: number, video?: string) {
    const viewport = { width, height: 720 };
    const p = await browser.newPage({
      viewport,
      isMobile: width < 600,
      hasTouch: width < 600,
      locale: "en-US",
      ...(record && video
        ? { recordVideo: { dir: record, size: viewport } }
        : {}),
    });
    p.setDefaultTimeout(8000);
    p.on("pageerror", (error) => logs.push(error.message));
    return p;
  }
  if (record) mkdirSync(record, { recursive: true });
  await saveQuiz(app);
  const [host, mia, ivo, liv, noa] = await Promise.all([
    page(1280, "host"),
    page(360, "phone"),
    page(390),
    page(360),
    page(370),
  ]);
  const voters = [mia, ivo, liv, noa];
  await host.goto(app.url);
  await click(host, "Start game");
  const pin = (await host.locator(".live-ticket strong").innerText()).replace(
    /\D/g,
    "",
  );
  await Promise.all(
    voters.map(async (p, i) => {
      await p.goto(app.url + "/?pin=" + pin);
      await p.getByLabel("Nickname").fill(["Mia", "Ivo", "Liv", "Noa"][i]);
      await click(p, "Join game");
      await p.getByText("4 joined").waitFor();
    }),
  );
  await host.getByText("4 joined").waitFor();
  return { host, mia, ivo, liv, noa, voters, logs };
}

async function vote(host: Page, p: Page, answer: string, afterMs: number) {
  await p.getByText(answer, { exact: true }).waitFor();
  // Deliberately vary arrival time so the result depends on speed as well as accuracy.
  await delay(afterMs);
  await p.locator("button.vote-tile").filter({ hasText: answer }).tap();
  await p.getByText("Answer received").waitFor();
  const right = ["Helsinki", "Mercury", "Three"].includes(answer);
  assert.equal(
    await p.locator(".receipt h2").innerText(),
    right ? "Correct!" : "Not quite!",
  );
  assert.equal(await host.locator(".receipt,.live-board").count(), 0);
}

async function reveal(host: Page, mia: Page, round: number) {
  await host.getByText(/4 \/ 4 answered/).waitFor();
  if (record) await delay(600);
  await click(host, "Reveal answers");
  await Promise.all(
    [host, mia].map((p) =>
      p.locator("[data-phase=locked] .mood-wait").waitFor(),
    ),
  );
  assert.equal(
    await mia.locator(".stage-points,.live-results,.live-board").count(),
    0,
  );
  await mia.locator("[data-phase=spotlight]").waitFor();
  if (round === 2) {
    await mia.getByText("Up 3 places").waitFor();
    await mia.getByText("2 in a row").waitFor();
    assert.match(
      await mia.locator(".show-kicker").innerText(),
      /Fastest|First/,
    );
    assert.match(await host.locator(".round-badges").innerText(), /Mia/);
  }
  if (round === 3) {
    await mia.getByText("Not quite!").waitFor();
    assert.match(
      await mia.locator(".stage-copy").innerText(),
      /Down [1-3] place/,
    );
    assert.equal(await mia.getByText("2 in a row").count(), 0);
  }
  await host.locator(".live-results").waitFor();
  await mia.locator(".live-results").waitFor();
  if (round > 1)
    await Promise.all(
      [host, mia].map(async (p) => {
        const row = p.locator('.live-board li:has([title="Mia"])');
        const delta = await row.evaluate(async (el) => {
          el.closest("ol")!.scrollIntoView({ block: "center" });
          const before = el.getBoundingClientRect().top;
          const motion = el.getAnimations()[0];
          if (!motion) return 0;
          await motion.finished;
          return before - el.getBoundingClientRect().top;
        });
        assert.ok(
          round === 2 ? delta > 0 : delta < 0,
          "Mia should travel from her previous row",
        );
      }),
    );
  if (record) await delay(1400);
}

async function checkPodium(host: Page, voters: Page[]) {
  await click(host, "Show podium");
  for (const p of [host, ...voters]) {
    await p.getByText("Final scores").waitFor();
    assert.deepEqual(
      await p
        .locator(".live-podium strong")
        .allTextContents()
        .then((names) => names.slice(0, 2)),
      ["Liv", "Mia"],
    );
  }
}

async function saveVideo(host: Page, mia: Page) {
  if (record) {
    await delay(3000);
    await Promise.all(
      [
        [host, "tv"],
        [mia, "phone"],
      ].map(async ([p, name]) => {
        const target = p as Page;
        await target.close();
        await target.video()!.saveAs(join(record, name + ".webm"));
      }),
    );
  }
}

test(
  "phones earn a streak, climb three places, drop after a mistake and see the correct podium",
  { timeout: 60000 },
  async (t) => {
    const { host, mia, ivo, liv, noa, voters, logs } = await startParty(t);
    await click(host, "Start quiz");
    await Promise.all([
      vote(host, ivo, "Helsinki", 150),
      vote(host, noa, "Helsinki", 320),
      vote(host, liv, "Helsinki", 500),
      vote(host, mia, "Helsinki", 1100),
    ]);
    await reveal(host, mia, 1);
    assert.equal(await mia.locator(".my-place").innerText(), "#4 of 4");
    await click(host, "Next question");
    await Promise.all([
      vote(host, mia, "Mercury", 600),
      vote(host, ivo, "Earth", 850),
      vote(host, noa, "Venus", 1100),
      vote(host, liv, "Mercury", 2250),
    ]);
    await reveal(host, mia, 2);
    assert.equal(await mia.locator(".my-place").innerText(), "#1 of 4");
    await host.getByLabel("Up 3 places", { exact: true }).waitFor();
    assert.equal(
      await host
        .locator(".live-board li")
        .first()
        .locator("span[title]")
        .first()
        .getAttribute("title"),
      "Mia",
    );
    await click(host, "Next question");
    await Promise.all([
      vote(host, mia, "Two", 700),
      vote(host, ivo, "Four", 900),
      vote(host, liv, "Three", 1200),
      vote(host, noa, "One", 1350),
    ]);
    await reveal(host, mia, 3);
    assert.equal(await mia.locator(".my-place").innerText(), "#2 of 4");
    assert.match(
      await mia.locator(".live-summary").innerText(),
      /Wrong · 0 points/,
    );
    await checkPodium(host, voters);
    await saveVideo(host, mia);
    assert.deepEqual(logs, []);
  },
);
