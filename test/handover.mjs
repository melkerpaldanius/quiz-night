// Exercise the exact archive as a recipient would. Uses temporary data and real LAN URLs.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  readFileSync,
  existsSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { chromium, webkit } from "playwright";
import { PNG } from "pngjs";
import jsQR from "jsqr";
import { loadPlayers } from "./load-players.mjs";
import { spotBox } from "./photo.ts";
import {
  isGraded,
  memeQuote,
  picks,
  rounds as groups,
  rehearsal,
} from "../scripts/rehearsal.mjs";
const n = Number(process.env.PLAYERS || 20);
assert.ok(Number.isInteger(n) && n > 0 && n <= 100);
const { players: names, questions: rounds } = rehearsal(n);

const archive = resolve(process.argv[2] || "release/Quiz Night.zip");
const sha = createHash("sha256").update(readFileSync(archive)).digest("hex");
const temp = mkdtempSync(join(tmpdir(), "Handover & restart – "));
const dir = join(temp, "Quiz Night");
execFileSync("unzip", ["-q", archive, "-d", temp]);
const evidence = process.env.QUIZ_EVIDENCE || join(temp, "evidence");
mkdirSync(evidence, { recursive: true });
console.log("Archive", sha, "Node", process.version, "Evidence", evidence);
assert.equal(existsSync(join(dir, "node_modules")), false);
assert.deepEqual(
  readFileSync(join(dir, "LICENSE")),
  readFileSync(new URL("../LICENSE", import.meta.url)),
);

const extra = loadPlayers(names, 20, dir);
let server;
const shutdownTimes = [];
async function start() {
  server = spawn("/bin/bash", [join(dir, "Start Quiz Night.command")], {
    cwd: temp,
    env: {
      PATH: dirname(process.execPath) + ":/usr/bin:/bin",
      HOME: temp,
      QUIZ_DIR: join(temp, "Test storage"),
      PORT: "0",
      QUIZ_NO_OPEN: "1",
      npm_config_offline: "true",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return await new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(
      () => reject(Error("No address from launcher " + out)),
      10000,
    );
    server.once("exit", () => {
      clearTimeout(timer);
      reject(Error("Launcher exited " + out));
    });
    server.stderr.on("data", (b) => (out += b));
    server.stdout.on("data", (b) => {
      out += b;
      const url = out.match(/http:\/\/127.0.0.1:\d+/)?.[0];
      if (url) {
        clearTimeout(timer);
        resolve(url);
      }
    });
  });
}
async function stop() {
  if (!server) return;
  const child = server;
  server = undefined;
  assert.ok(
    child.exitCode === null && child.signalCode === null,
    "Quiz Night exited before the stop command",
  );
  const exited = once(child, "exit");
  const start = performance.now();
  child.stdout.once("data", (chunk) =>
    console.log(
      "Received stop notice after",
      Math.ceil(performance.now() - start),
      "ms",
      String(chunk).trim(),
    ),
  );
  child.kill("SIGINT");
  const timer = setTimeout(() => child.kill("SIGTERM"), 180000);
  const [code] = await exited;
  clearTimeout(timer);
  console.log(
    "Shutdown returned",
    code,
    "after",
    Math.ceil(performance.now() - start),
    "ms",
  );
  shutdownTimes.push(Math.ceil(performance.now() - start));
  assert.equal(code, 0);
}
const click = (page, name) =>
  page.getByRole("button", { name, exact: true }).click();
const text = (page, name) =>
  page.getByText(name, { exact: true }).first().waitFor();
const shot = (page, name) =>
  page.screenshot({
    path: join(evidence, name + ".png"),
    animations: "disabled",
    fullPage: true,
  });
async function qr(page) {
  const img = page.locator(".network img");
  await img.waitFor();
  await img.evaluate((i) => i.decode());
  const png = PNG.sync.read(await img.screenshot());
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded, "rendered QR should decode");
  return decoded.data;
}
const errors = [];
const browser = await chromium.launch({ channel: "chrome" });
const mobileEngine =
  process.env.PHONE_ENGINE === "webkit" ? await webkit.launch() : browser;
const tabs = [];
const allowed = new Set();
async function tab(width = 1280, height = 720, mobile = false) {
  const p = await (mobile ? mobileEngine : browser).newPage({
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    locale: "en-US",
  });
  tabs.push(p);
  p.setDefaultTimeout(15000);
  if (process.env.DETAIL) {
    const idx = tabs.length - 1;
    for (const event of ["request", "requestfinished", "requestfailed"])
      p.on(event, (r) =>
        console.log(
          idx,
          event,
          new URL(r.url()).pathname,
          r.failure()?.errorText || "",
        ),
      );
  }
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !allowed.has(new URL(r.url()).origin))
      errors.push("Unexpected network request " + r.url());
  });
  return p;
}
async function vote(page, q, step) {
  if (step === "-") return;
  if (q.type === "spot") {
    const photo = page.locator(spotBox);
    const { width, height } = await photo.boundingBox();
    const [x, y] = picks(q, step);
    await photo.tap({
      position: { x: (x / 10_000) * width, y: (y / 10_000) * height },
    });
  } else if (q.type === "ends") {
    for (const [i, mark] of picks(q, step).entries())
      await page.getByRole("slider").nth(i).fill(String(mark));
  } else if (!q.options.length && q.type !== "rating") {
    await page.getByLabel("Your answer").fill(step);
  } else {
    const tiles = page.locator(".vote-tile");
    const texts = await tiles.locator("> span").allInnerTexts();
    const options = texts.map((text) => ({ text }));
    const marks = picks({ type: q.type, options }, step);
    const places =
      q.type === "rating"
        ? [Number(step) - 1]
        : q.type === "ratings"
          ? marks.flatMap((mark, i) => (mark ? 5 * i + mark - 1 : []))
          : marks;
    for (const place of places) await tiles.nth(place).tap();
  }
  if (
    ["multi", "order", "cloud", "open", "text", "number", "spot", "favorites", "ratings", "ends"].includes(
      q.type,
    )
  )
    await click(page, "Submit");
  await text(page, received(q));
}
// Reads a list on the shared screen to its last page.
async function everyPage(host, list, things) {
  const rows = await host.locator(list).allInnerTexts();
  const next = host.getByRole("button", { name: "Next " + things });
  while ((await next.count()) && (await next.isEnabled())) {
    await next.click();
    rows.push(...(await host.locator(list).allInnerTexts()));
  }
  return rows;
}
async function checkLeaderboard(host, scores) {
  const board = await everyPage(host, ".live-board li", "standings");
  assert.equal(board.length, n);
  for (const name of names)
    assert.equal(
      digits(
        board.find(
          (row) =>
            row.startsWith(name) && !row.slice(name.length).startsWith("-"),
        ),
      ),
      scores[name],
      name,
    );
}
// Everything that people wrote is there, and nobody can tell who wrote it.
async function checkNotes(host, steps) {
  const written = steps.filter((step) => step !== "-");
  const notes = await everyPage(host, ".note", "answers");
  assert.deepEqual(notes.sort(), written.sort());
}
// Everyone has a mark on both lines, which take the place of the leaderboard.
async function checkMarks(host, steps) {
  const marks = steps.filter((step) => step !== "-").length;
  assert.equal(await host.locator(".end-line .end-mark").count(), 2 * marks);
}
const received = (q) =>
  q.type === "popular" ? "Vote received" : "Answer received";
const digits = (str) => Number(str.replace(/\D/g, ""));
const scores = Object.fromEntries(names.map((n) => [n, 0]));
const results = [];
try {
  const url = await start();
  allowed.add(url);
  const host = await tab();
  const guide = await tab();
  const worksheet = join(dir, "Phone test", "Run the check.html");
  const loopback = process.env.QUIZ_TEST_LOOPBACK === "1";
  if (loopback) {
    console.log("Simulated network via localhost, worksheet loaded in memory");
    await guide.setContent(readFileSync(worksheet, "utf8"));
    await host.route("**/api/network", async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      const network = await response.json();
      await route.fulfill({
        response,
        json: { ...network, addresses: ["localhost"] },
      });
    });
  } else {
    await guide.goto(pathToFileURL(worksheet).href);
  }
  assert.equal(await guide.locator("tbody tr").count(), rounds.length);
  for (const [button, counts] of [
    ["One phone", "1 correct · 0 wrong · 0 skipped"],
    ["Eight phones", "5 correct · 2 wrong · 1 skipped"],
    ["20 phones", "14 correct · 4 wrong · 2 skipped"],
    ["100 phones", "64 correct · 24 wrong · 12 skipped"],
  ]) {
    await click(guide, button);
    assert.equal(
      await guide.locator("tbody .expected").first().innerText(),
      counts,
    );
  }
  await guide.getByLabel("Players", { exact: true }).fill(String(n));
  await shot(guide, "guide");
  const expected = await guide.locator("tbody .expected").allTextContents();
  await host.goto(url);
  await text(host, "My quizzes");
  assert.equal(await host.locator(".pack").count(), 7);
  assert.equal(
    (await host.locator(".pack small").allTextContents()).reduce(
      (a, b) => a + digits(b),
      0,
    ),
    110,
  );
  await shot(host, "library");
  await click(host, "Connect");
  const check = await qr(host);
  const base = new URL(check).origin;
  if (loopback) assert.equal(base, "http://localhost:" + new URL(url).port);
  allowed.add(base);
  const phones = await Promise.all(
    names
      .slice(0, 20)
      .map((_, i) =>
        tab(
          [320, 360, 375, 390, 393, 412, 428, 430][i % 8],
          i ? 812 : 640,
          true,
        ),
      ),
  );
  await phones[0].goto(check);
  await phones[0].getByText(/Connected to Quiz Night/).waitFor();
  await click(host, "Library");
  await click(host, "Import or paste");
  let file = join(dir, "Phone test", "Phone check.json");
  if (process.env.LARGE_PHOTOS === "1") {
    const sample = JSON.parse(readFileSync(file, "utf8"));
    const picture = sample.questions.find((q) => q.type === "picture");
    // Add texture to the portraits so the real import, export and game carry larger images.
    for (const option of picture.options) {
      const png = PNG.sync.read(
        Buffer.from(option.image.split(",")[1], "base64"),
      );
      for (let i = 0; i < png.data.length; i++)
        if ((i + 1) % 4 !== 0) png.data[i] ^= Math.floor(Math.random() * 64);
      option.image =
        "data:image/png;base64," + PNG.sync.write(png).toString("base64");
    }
    picture.image = picture.options[1].image;
    file = join(temp, "Large photos.json");
    writeFileSync(file, JSON.stringify(sample));
    console.log(
      "Picture payload in import",
      readFileSync(file).length,
      "bytes",
    );
  }
  await host.getByLabel("Import quiz", { exact: true }).setInputFiles(file);
  const lastRound = rounds.length + ". " + rounds.at(-1).question.prompt;
  await host.getByRole("button", { name: lastRound }).waitFor();
  const editorPhoto = process.env.LARGE_PHOTOS === "editor";
  if (editorPhoto) {
    const picture = rounds[10].question;
    await host.getByRole("button", { name: "11. " + picture.prompt }).click();
    const owl = PNG.sync.read(
      Buffer.from(picture.image.split(",")[1], "base64"),
    );
    const scale = 5;
    const png = new PNG({
      width: owl.width * scale,
      height: owl.height * scale,
    });
    let seed = 17;
    for (let y = 0; y < png.height; y++)
      for (let x = 0; x < png.width; x++) {
        const source =
          4 * (Math.floor(y / scale) * owl.width + Math.floor(x / scale));
        const target = 4 * (y * png.width + x);
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        // Keep a large, textured upload while preserving the matching portrait.
        for (let c = 0; c < 3; c++)
          png.data[target + c] = owl.data[source + c] ^ (seed >>> 26);
        png.data[target + 3] = 255;
      }
    const blob = {
      name: "owl.png",
      mimeType: "image/png",
      buffer: PNG.sync.write(png),
    };
    for (const label of ["Question photo", "Answer 2 photo"]) {
      await host.getByLabel(label, { exact: true }).setInputFiles(blob);
      await host.waitForFunction(
        (name) =>
          document.querySelector('img[alt="' + name + '"]')?.naturalWidth ===
          1200,
        label,
      );
    }
  }
  await shot(host, "editor");
  await click(host, "Save quiz");
  await host.getByRole("heading", { name: "Phone check" }).waitFor();
  const download = host.waitForEvent("download");
  await click(host, "Export");
  const saved = JSON.parse(readFileSync(await (await download).path(), "utf8"));
  const original = JSON.parse(readFileSync(file, "utf8"));
  if (editorPhoto) {
    const picture = saved.questions[10];
    assert.equal(picture.image, picture.options[1].image);
    assert.ok(
      picture.image.startsWith("data:image/jpeg;base64,") &&
        picture.image.length > 100000,
    );
    original.questions[10].image = original.questions[10].options[1].image =
      picture.image;
    console.log(
      "Editor generated a 1200 x 900 JPEG of",
      Buffer.from(picture.image.split(",")[1], "base64").length,
      "bytes",
    );
  }
  assert.deepEqual(saved.questions, original.questions);
  await click(host, "Start game");
  await text(host, "0 joined");
  assert.ok(
    await host.getByRole("button", { name: "Start quiz" }).isDisabled(),
  );
  const link = await qr(host);
  const pin = new URL(link).searchParams.get("pin");
  assert.equal(new URL(link).origin, base);
  assert.equal(
    pin,
    (await host.locator(".live-ticket strong").innerText()).replace(/\D/g, ""),
  );
  console.log(
    "QR verified on",
    new URL(link).hostname,
    "with",
    browser.version(),
    "phones",
    mobileEngine.browserType().name(),
    mobileEngine.version(),
  );
  // First player types the address and intentionally gets the PIN wrong.
  await phones[0].goto(base);
  await phones[0].getByLabel("Nickname").fill(names[0]);
  await phones[0].getByLabel("Game PIN").fill("000000");
  await click(phones[0], "Join game");
  await phones[0].getByText(/Check your game PIN/).waitFor();
  await phones[0].getByLabel("Game PIN").fill(pin);
  await click(phones[0], "Join game");
  await text(host, "1 joined");
  // Block one WebSocket connection to force the browser's polling fallback.
  let polling = false;
  const last = phones.at(-1);
  const testFallback = n > 1 && process.env.BLOCK_WS !== "0";
  const started = performance.now();
  if (testFallback)
    await last.routeWebSocket("**/socket.io/**", (ws) => ws.close());
  last.on("request", (r) => {
    if (r.url().includes("transport=polling")) polling = true;
  });
  await Promise.all([
    extra.join(base, pin),
    ...phones.slice(1).map(async (p, i) => {
      await p.goto(link);
      assert.equal(await p.getByLabel("Game PIN").inputValue(), pin);
      if (i === 0) {
        await p.getByLabel("Nickname").fill("ari");
        await click(p, "Join game");
        await p.getByText(/name is taken/).waitFor();
      }
      await p.getByLabel("Nickname").fill(names[i + 1]);
      await click(p, "Join game");
      await p.getByText(/Waiting for the host/).waitFor();
    }),
  ]);
  await text(host, n + " joined");
  console.log(
    "All player connections confirmed after",
    Math.ceil(performance.now() - started),
    "ms",
  );
  if (testFallback) assert.ok(polling, "HTTP polling fallback used");
  await shot(host, "lobby");
  await host.reload();
  await host.getByRole("button", { name: /Resume game/ }).click();
  await text(host, n + " joined");
  console.log(
    n +
      " joined, invalid PIN and host resume verified" +
      (testFallback
        ? ", duplicate nickname and polling fallback verified"
        : ""),
  );
  // Exercise an actual photo retry on the same phone that falls back to HTTP.
  let interruptedPhoto;
  let retriedPhoto = false;
  if (phones.length === 20) {
    // Keep the route for the whole game. With `times: 1`, Playwright removes it
    // while the phone retries and can miss the response that this check needs.
    await last.route("**/photos/*", async (route) => {
      if (interruptedPhoto) return route.continue();
      interruptedPhoto = new URL(route.request().url()).pathname;
      await route.abort("failed");
    });
    last.on("response", (response) => {
      if (
        new URL(response.url()).pathname === interruptedPhoto &&
        response.ok() &&
        response.request().resourceType() === "xhr"
      ) {
        retriedPhoto = true;
        console.log("Recovered photo via XHR", new URL(response.url()).search);
      }
    });
  }
  await click(host, "Start quiz");
  for (const [j, { question: q, steps, right }] of rounds.entries()) {
    const pages = [host, ...phones];
    const graded = isGraded(q, right);
    const opened = performance.now();
    await Promise.all(
      pages.map((p) =>
        p
          .getByText(q.prompt, { exact: true })
          .first()
          .waitFor({ timeout: q.type === "picture" ? 45000 : 15000 }),
      ),
    );
    if (j === 0) {
      await click(host, "Mute music");
      await click(host, "Enable music");
      await shot(phones[0], "phone-question");
    }
    if (q.type === "picture") {
      await Promise.all(
        pages.map(async (p) => {
          await p
            .locator(".live img")
            .evaluateAll((els) => Promise.all(els.map((i) => i.decode())));
          assert.deepEqual(
            await p
              .locator(".live img")
              .evaluateAll((els) => els.map((i) => i.naturalWidth)),
            editorPhoto
              ? [1200, 240, 1200, 240, 240]
              : [240, 240, 240, 240, 240],
          );
        }),
      );
      if (phones.length === 20) {
        assert.ok(
          interruptedPhoto,
          "A phone should lose its first photo request",
        );
        assert.ok(
          retriedPhoto,
          "The same image must be fetched again successfully",
        );
        console.log("Verified photo retry in a full room");
      }
      console.log(
        "Pictures visible after",
        Math.ceil(performance.now() - opened),
        "ms, host time remaining",
        await host.locator(".live-clock").innerText(),
      );
      await shot(host, "pictures");
      await shot(phones[1] || phones[0], "phone-pictures");
    }
    await Promise.all([
      extra.vote(j, steps),
      ...phones.map((p, i) => vote(p, q, steps[i])),
    ]);
    if (j === 0) {
      // Round one includes correct, incorrect and unanswered phones. Reload
      // them together, including the phone using the polling fallback.
      const reconnect = phones.length === 20 ? [0, 5, 7, 19] : [0];
      await Promise.all(
        reconnect.map(async (i) => {
          const phone = phones[i];
          await phone.reload();
          await text(phone, names[i]);
          if (steps[i] === "-") {
            await text(phone, q.prompt);
            assert.equal(
              await phone.locator("button.vote-tile").count(),
              q.options.length,
            );
          } else {
            await text(phone, "Answer received");
            assert.equal(await phone.locator("button.vote-tile").count(), 0);
          }
        }),
      );
      console.log(
        reconnect.length,
        "phones reconnected with their identities and vote states",
      );
      await shot(phones[0], "phone-locked-in");
    }
    await Promise.all(
      phones.map(async (p, i) => {
        if (steps[i] === "-") return;
        assert.equal(await p.locator(".live-prompt").count(), graded ? 0 : 1);
        const heading = await p.locator(".receipt h2").innerText();
        assert.equal(
          heading,
          !graded
            ? received(q)
            : i % 8 < groups[j].right
              ? "Correct!"
              : "Not quite!",
        );
        assert.equal(await p.locator(".vote-tile,.receipt img").count(), 0);
      }),
    );
    const skipped = steps.filter((s) => s === "-").length;
    if (skipped !== n) {
      await host
        .getByText(new RegExp(n - skipped + " / " + n + " answered"))
        .waitFor();
      await click(host, "Reveal answers");
    }
    // Check both surfaces during the actual server-driven reveal. A skipped
    // round also reaches these states automatically when its timer runs out.
    const sample = phones[0];
    await Promise.all(
      [host, sample].map((p) =>
        p.locator("[data-phase=locked] .mood-wait").waitFor(),
      ),
    );
    const lockedAt = performance.now();
    assert.equal(
      await host.locator(".live-board, .live-results, footer button").count(),
      0,
    );
    if (j === 0) {
      assert.ok(
        await sample
          .locator(".owl-wrap")
          .evaluate((el) => el.getAnimations({ subtree: true }).length > 0),
      );
      await Promise.all([
        shot(host, "suspense"),
        shot(sample, "phone-suspense"),
      ]);
    }
    await Promise.all(
      [host, sample].map((p) =>
        p.locator("[data-phase=spotlight] .stage-copy").waitFor(),
      ),
    );
    assert.ok(
      performance.now() - lockedAt > 850,
      "The reveal must pause before displaying an answer",
    );
    if (q.type === "popular") {
      const copy = await sample.locator(".stage-copy").innerText();
      assert.match(copy, /Most votes!/);
      assert.doesNotMatch(copy, /fastest|wrong|correct|in a row/i);
    } else if (right !== null) {
      const personal = await sample.locator(".stage-copy h1").innerText();
      assert.equal(
        personal,
        steps[0] === "-" ? "No answer" : right ? "Correct!" : "Not quite!",
      );
    } else {
      assert.doesNotMatch(
        await sample.locator(".stage-copy").innerText(),
        /fastest|wrong|correct|points|in a row/i,
      );
    }
    if ([0, 2, 3, 11].includes(j)) {
      await sample.waitForFunction(
        () =>
          !document
            .querySelector(".stage-points [aria-hidden]")
            ?.textContent?.startsWith("+0 "),
      );
      await sample
        .locator(".show-owl")
        .evaluate((el) =>
          Promise.all(
            el.getAnimations().map((animation) => animation.finished),
          ),
        );
      await Promise.all([
        shot(host, "verdict-" + (j + 1)),
        shot(sample, "phone-verdict-" + (j + 1)),
      ]);
    }
    await Promise.all(pages.map((p) => p.locator(".live-summary p").waitFor()));
    if (q.meme) {
      await host.locator(".meme[data-playing]").waitFor({ state: "attached" });
      assert.equal(
        await host.locator(".meme figcaption").innerText(),
        memeQuote,
      );
      for (const p of phones)
        assert.ok(!(await p.content()).includes(memeQuote));
    }
    const summary = await host.locator(".live-summary p").innerText();
    assert.equal(summary, expected[j], "Guide disagrees with round " + (j + 1));
    const feedback = await Promise.all(
      phones.map(async (p, i) => {
        assert.equal(await p.locator(".live-summary p").innerText(), summary);
        assert.ok(
          await p.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth + 1,
          ),
          "Mobile overflow " + names[i] + " on " + q.type,
        );
        const points = p.locator(".live-summary strong");
        if (right === null) {
          assert.equal(await points.count(), 0);
          return 0;
        }
        const label = await points.innerText();
        const earned = digits(label);
        assert.ok(earned === 0 || (earned >= 500 && earned <= 1000));
        if (q.type === "popular")
          assert.equal(earned, i % 8 < groups[j].right ? 1000 : 0);
        if (steps[i] === "-") assert.match(label, /Skipped/);
        scores[names[i]] += earned;
        return earned;
      }),
    );
    feedback.push(...(await extra.results(j, scores)));
    if (right !== null)
      assert.equal(feedback.filter((n) => n > 0).length, right);
    if (j === 2) await shot(host, "top-scores");
    if (q.type === "open") await checkNotes(host, steps);
    else if (q.type === "ends") await checkMarks(host, steps);
    else await checkLeaderboard(host, scores);
    assert.ok(
      await host.evaluate(() => document.body.scrollHeight <= innerHeight + 1),
      "TV overflow on " + q.type,
    );
    if ([0, 2, 5, 7, 9, 10, 11].includes(j))
      await shot(host, "result-" + (j + 1));
    if (j === 2) await shot(phones[0], "phone-result");
    if (j === 0)
      assert.equal(
        await host.locator("[aria-label^='Up '],[aria-label^='Down ']").count(),
        0,
      );
    results.push({ question: j + 1, type: q.type, summary });
    console.log(j + 1, q.type, summary);
    await click(
      host,
      j === rounds.length - 1 ? "Show podium" : "Next question",
    );
  }
  await Promise.all([host, ...phones].map((p) => text(p, "Final scores")));
  await extra.podium(rounds.length - 1, scores);
  await shot(host, "podium");
  const podium = await host.locator(".live-podium strong").allTextContents();
  const ranking = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  assert.deepEqual(
    podium.map((n) => scores[n]),
    ranking.slice(0, 3).map(([, s]) => s),
  );
  await click(host, "Finish");
  await click(host, "Reports");
  await host
    .locator(".stats")
    .nth(rounds.length - 1)
    .waitFor();
  await shot(host, "reports");
  const hostFirst = process.env.HOST_FIRST === "1";
  if (hostFirst) await stop();
  console.log("Closing clients after checking the saved report");
  await extra.leave();
  for (const p of phones) await p.close();
  if (!hostFirst) await stop();
  const restarted = await start();
  allowed.add(restarted);
  await host.goto(restarted);
  await host.getByRole("heading", { name: "Phone check" }).waitFor();
  await click(host, "Reports");
  await host
    .locator(".stats")
    .nth(rounds.length - 1)
    .waitFor();
  for (const [j, summary] of (
    await host.locator(".stats").allInnerTexts()
  ).entries()) {
    const r = rounds[j];
    const expectedStats = isGraded(r.question, r.right)
      ? expected[j]
      : expected[j].split(" · ").slice(-1)[0];
    assert.ok(summary.includes(expectedStats), summary);
  }
  const totals = await host.locator("ol li").allInnerTexts();
  for (const [i, [name, score]] of ranking.entries()) {
    assert.equal(digits(totals[i]), score);
    assert.equal(
      digits(
        totals.find(
          (row) =>
            row.startsWith(name) && !row.slice(name.length).startsWith("-"),
        ),
      ),
      score,
    );
  }
  const anonymous = host.locator(".sheet details").nth(7);
  await anonymous.locator("summary").click();
  assert.equal(await anonymous.getByText(/^Anonymous ·/).count(), n);
  assert.deepEqual(errors, []);
  writeFileSync(
    join(evidence, "results.json"),
    JSON.stringify(
      {
        sha,
        node: process.version,
        chrome: browser.version(),
        phones:
          mobileEngine.browserType().name() + " " + mobileEngine.version(),
        shutdownTimes,
        results,
        ranking,
      },
      null,
      2,
    ),
  );
  console.log(
    "Verified cumulative points, podium, anonymous report and persistence after restart",
    ranking,
  );
} catch (err) {
  console.error(String(err));
  await Promise.all(
    tabs.map((p, i) =>
      p.isClosed() ? null : shot(p, "error-" + i).catch(() => {}),
    ),
  );
  console.error(errors);
  throw err;
} finally {
  extra.close();
  if (mobileEngine !== browser) await mobileEngine.close();
  await browser.close();
  await stop();
}
assert.ok(
  shutdownTimes.every((ms) => ms < 10000),
  "Slow stop after a full game: " + shutdownTimes.join(", ") + " ms",
);
