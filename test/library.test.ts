import { readFileSync } from "node:fs";
import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser, type Page } from "playwright";
import { starters } from "../src/starter.ts";
import type { Quiz } from "../src/types.ts";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { build } from "esbuild";

let browser: Browser;
const assets = new Map<string, Uint8Array>();
before(async () => {
  const bundle = await build({
    entryPoints: ["src/app.tsx"],
    bundle: true,
    minify: true,
    outdir: "dist",
    write: false,
  });
  for (const file of bundle.outputFiles)
    assets.set(file.path.split("/").pop()!, file.contents);
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const quiz = {
  ...starters[0],
  id: "saved",
  title: "My draft",
  questions: starters[0].questions.slice(0, 1),
};
const library = {
  quizzes: [quiz],
  versions: { saved: "v1" },
  tasks: [],
  reports: [],
  addresses: [],
  laptop: true,
  port: 3000,
  warnings: ["Picture missing"],
};
// Tests give whole quizzes. The page gets a list, and one of them on request.
type Shown = { quizzes: Quiz[]; versions?: Record<string, string> };
const listed = ({ versions = {}, ...rest }: Shown) => ({
  ...rest,
  quizzes: rest.quizzes.map(({ id, title, theme, questions, image }) => ({
    id,
    title,
    theme,
    questions: questions.length,
    stamp: "stamp-" + versions[id],
    ...(image && { cover: true as const }),
  })),
});
function whole({ quizzes, versions }: Shown, id: string) {
  const quiz = quizzes.find((quiz) => quiz.id === id);
  return { quiz, version: versions?.[id] };
}

async function fixture(
  t: TestContext,
  handler: (action: string, body: any) => unknown,
) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(3500);
  await page.routeWebSocket("**/*", (ws) => ws.close());
  // What the newest request for the library got, also when an older one is slow.
  let shown: Shown = library;
  let asked = 0;
  let newest = 0;
  await page.route("**/*", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const asset = assets.get(pathname.slice(1));
    if (asset)
      return route.fulfill({
        contentType: pathname.endsWith(".css") ? "text/css" : "text/javascript",
        body: Buffer.from(asset),
      });
    if (pathname === "/") return route.fulfill({ path: "index.html" });
    if (pathname === "/api/bootstrap")
      return route.fulfill({ json: { token: "host" } });
    if (!pathname.startsWith("/api/")) return route.abort();
    const action = pathname.slice(5);
    const body = route.request().postDataJSON();
    const turn = ++asked;
    let json = (await handler(action, body)) ?? library;
    if (json instanceof Error)
      return route.fulfill({ status: 409, json: { error: json.message } });
    if (action === "library") {
      assert.equal(body.summaries, true);
      const answer = json as Shown;
      if (turn > newest) [newest, shown] = [turn, answer];
      json = listed(answer);
    }
    if (action === "quiz" && "quizzes" in (json as object))
      json = whole(shown, body.id);
    await route.fulfill({ json });
  });
  await page.goto("http://localhost:7777/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("heading", { name: "My quizzes" }).waitFor();
  return { page, click };
}

test("an editor retains the version of its original snapshot when a delayed library request completes", async (t) => {
  const pending = Promise.withResolvers<void>();
  let reads = 0,
    save;
  const { page, click } = await fixture(t, async (action, body) => {
    if (action === "library" && ++reads > 1) {
      await pending.promise;
      return {
        ...library,
        versions: { saved: "v2" },
        quizzes: [{ ...quiz, title: "Co-host revision" }],
      };
    }
    if (action === "save") {
      save = body;
      return Error("Conflict");
    }
  });
  await click("Refresh library");
  await click("Edit quiz");
  await page.getByLabel("Quiz title").fill("Local edit");
  const complete = page.waitForResponse("**/api/library");
  pending.resolve();
  await (await complete).finished();
  await click("Save quiz");
  await page.getByText(/Conflict/).waitFor();
  assert.equal((save as any).version, "v1");
  assert.equal((save as any).quiz.title, "Local edit");
});

const two = {
  ...library,
  quizzes: [quiz, { ...quiz, id: "other", title: "Other" }],
  versions: { saved: "v1", other: "v7" },
  warnings: [],
};

test("a slow quiz says that it loads, and another choice keeps it from opening", async (t) => {
  const slow = Promise.withResolvers<void>();
  const asked: string[] = [];
  const { page, click } = await fixture(t, async (action, body) => {
    if (action === "library") return two;
    if (action !== "quiz") return;
    asked.push(body.id);
    if (body.id === "saved") await slow.promise;
    return two;
  });
  assert.deepEqual(asked, [], "a list needs no photos");
  const loading = page.getByRole("status").getByText("Loading the quiz…");
  await click("Edit quiz");
  await loading.waitFor();
  await page.locator(".pack").filter({ hasText: "Other" }).click();
  await loading.waitFor({ state: "detached" });
  const complete = page.waitForResponse("**/api/quiz");
  slow.resolve();
  await (await complete).finished();
  assert.equal(await page.locator(".cover h2").innerText(), "Other");
  await click("Edit quiz");
  assert.equal(await page.getByLabel("Quiz title").inputValue(), "Other");
  assert.deepEqual(asked, ["saved", "other"]);
});

test("a quiz that cannot be loaded says why, and works again after another try", async (t) => {
  for (const [button, opened] of [
    ["Practice", (p: Page) => p.locator(".vote-tile").first()],
    ["Flashcards", (p: Page) => p.getByText("Show answer")],
    ["Duplicate quiz", (p: Page) => p.getByLabel("Quiz title")],
    ["Edit quiz", (p: Page) => p.getByLabel("Quiz title")],
  ] as const) {
    let broken = true;
    const { page, click } = await fixture(t, (action) => {
      if (action === "library") return two;
      if (action === "quiz") return broken ? Error("Restore the photo") : two;
    });
    await click(button);
    await page.getByRole("alert").getByText("Restore the photo").waitFor();
    assert.equal(await page.getByText("Loading the quiz…").count(), 0);
    assert.equal(await opened(page).count(), 0);
    broken = false;
    await click(button);
    await opened(page).waitFor();
  }
});

test("adding from another quiz waits for its questions, and can try again", async (t) => {
  let answer = Promise.withResolvers<unknown>();
  const { page, click } = await fixture(t, async (action, body) => {
    if (action === "library") return two;
    if (action === "quiz") return body.id === "other" ? answer.promise : two;
  });
  await click("Edit quiz");
  await click("Add from another quiz");
  const add = page.getByRole("button", { name: "Add question to quiz" });
  await page.getByRole("status").getByText("Loading the quiz…").waitFor();
  assert.ok(await add.isDisabled());
  const broken = answer;
  answer = Promise.withResolvers();
  broken.resolve(Error("Restore the photo"));
  await page.getByRole("alert").getByText("Restore the photo").waitFor();
  answer.resolve(two);
  await click("Retry");
  await page.locator(".qe-picks input").check();
  await add.click();
  await page.getByRole("button", { name: /^2\. / }).waitFor();
});

const white =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='40'%3E%3Crect width='60' height='40' fill='white'/%3E%3C/svg%3E";

test("the library shows the cover of the chosen quiz, and the night sky without one", async (t) => {
  const slow = Promise.withResolvers<object>();
  const asked: string[] = [];
  const covered = (id: string, title: string) => ({
    ...quiz,
    id,
    title,
    image: white,
  });
  const shelf = {
    ...two,
    quizzes: [
      covered("saved", "Summer"),
      covered("slow", "Slow"),
      { ...quiz, id: "bare", title: "Bare" },
      covered("broken", "Broken"),
    ],
  };
  const { page } = await fixture(t, (action, { id }) => {
    if (action === "library") return shelf;
    if (action !== "cover") return;
    asked.push(id);
    if (id === "broken") return Error("Restore the photo");
    return id === "slow" ? slow.promise : { image: white };
  });
  const cover = page.locator(".cover img");
  const pick = async (title: string) => {
    await page.locator(".pack").filter({ hasText: title }).click();
    await page.locator(".cover h2").getByText(title).waitFor();
  };
  await cover.waitFor();
  assert.equal(await cover.getAttribute("alt"), "", "the title says it");
  await pick("Slow");
  assert.equal(await cover.count(), 0, "not the cover of another quiz");
  await pick("Bare");
  const late = page.waitForResponse("**/api/cover");
  slow.resolve({ image: white });
  await (await late).finished();
  assert.equal(await cover.count(), 0);
  const failed = page.waitForResponse("**/api/cover");
  await pick("Broken");
  await (await failed).finished();
  assert.equal(await cover.count(), 0);
  assert.ok(await page.locator(".cover .nightscape").isVisible());
  assert.equal(await page.getByRole("alert").count(), 0, "it is decoration");
  assert.deepEqual(asked, ["saved", "slow", "broken"]);
});

test("the bin names the version that the list shows", async (t) => {
  let sent: object | undefined;
  const { page } = await fixture(t, (action, body) => {
    if (action === "library") return two;
    if (action === "delete") sent = body;
  });
  page.on("dialog", (dialog) => dialog.accept());
  const reload = page.waitForRequest("**/api/library");
  await page.getByRole("button", { name: "Delete quiz" }).click();
  await reload;
  assert.deepEqual(sent, { id: "saved", stamp: "stamp-v1" });
});

test("a slow older library response cannot replace a newer one", async (t) => {
  const pending = Promise.withResolvers<void>();
  let reads = 0;
  const { page, click } = await fixture(t, async (action) => {
    if (action !== "library") return;
    if (++reads === 2) await pending.promise;
    else if (reads > 2)
      return { ...library, quizzes: [{ ...quiz, title: "Newest" }] };
  });
  await click("Refresh library");
  await click("Refresh library");
  await page.getByRole("heading", { name: "Newest" }).waitFor();
  const complete = page.waitForResponse("**/api/library");
  pending.resolve();
  await (await complete).finished();
  await click("Edit quiz");
  assert.equal(await page.getByLabel("Quiz title").inputValue(), "Newest");
});

test("the library surfaces photo warnings, single question counts and import tools", async (t) => {
  const { page, click } = await fixture(t, () => library);
  assert.match(await page.locator("main").innerText(), /Picture missing/);
  assert.equal(await page.locator(".pack small").innerText(), "1 question");
  await click("Import or paste");
  await page.getByLabel("Paste questions").waitFor();
  await page.getByRole("button", { name: "Import quiz" }).waitFor();
});

test("network refresh works from offline, preserves available choices and never shows a stale QR", async (t) => {
  let addresses: string[] = [];
  const pending = Promise.withResolvers<void>();
  const { page, click } = await fixture(t, async (action) => {
    if (action === "network" && addresses[0] === "10.1.1.1")
      await pending.promise;
    return action === "network"
      ? { port: 3000, addresses }
      : { ...library, addresses };
  });
  await click("Connect");
  await page.getByText(/No LAN address/).waitFor();
  addresses = ["192.168.1.1", "192.168.1.2"];
  await click("Refresh addresses");
  await page.getByLabel("Network address").selectOption(addresses[1]);
  const img = page.getByAltText("Scan QR code");
  async function decode() {
    const src = await img.getAttribute("src");
    const png = PNG.sync.read(Buffer.from(src!.split(",")[1], "base64"));
    return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data;
  }
  assert.equal(await decode(), "http://192.168.1.2:3000/api/check");
  addresses.reverse();
  await click("Refresh addresses");
  await img.waitFor();
  assert.equal(
    await page.getByLabel("Network address").inputValue(),
    "192.168.1.2",
  );
  addresses = ["10.1.1.1"];
  await click("Refresh addresses");
  assert.equal(await img.count(), 0);
  pending.resolve();
  await img.waitFor();
  assert.equal(await decode(), "http://10.1.1.1:3000/api/check");
  addresses = [];
  await click("Refresh addresses");
  await page.getByText(/No LAN address/).waitFor();
  assert.equal(await img.count(), 0);
});

test("reports fetch rounds on expansion, show participation counts and recover from a failed read", async (t) => {
  const ranks = [
    { name: "Player", score: 1000 },
    { name: "Rae", score: 0 },
    { name: "Ali", score: 0 },
  ];
  const reports = ["First", "Second"].map((id) => ({
    id,
    title: id,
    date: "2000-01-01",
    ranks,
  }));
  const reads: string[] = [];
  const { page, click } = await fixture(t, (action, body) => {
    if (action === "library") return { ...library, reports };
    if (action === "report") {
      reads.push(body.id);
      if (reads.length === 2) return Error("Missing image");
      const question = quiz.questions[0];
      const results = [
        { answer: question.correct, points: 1000, name: "Player" },
      ];
      return {
        ...reports.find((r) => r.id === body.id),
        rounds: [
          { question, results, participants: 2 },
          { question, results },
          {
            question: { ...question, type: "poll", correct: [] },
            results: [],
            participants: 3,
          },
        ],
      };
    }
  });
  assert.deepEqual(reads, []);
  await click("Reports");
  await page.getByText(/1 correct · 0 wrong · 1 skipped/).waitFor();
  // A legacy round has no attendance snapshot. Later arrivals are not skips.
  assert.equal(
    await page.locator(".stats").nth(1).innerText(),
    "1 vote · 1 correct · 0 wrong",
  );
  await page.getByText(/0 votes · 3 skipped/).waitFor();
  assert.deepEqual(reads, ["First"]);
  await page
    .locator("summary")
    .filter({ hasText: /Second ·/ })
    .click();
  await page.getByText(/Missing image/).waitFor();
  await click("Retry");
  // The error disappears before the new request is sent, so wait for its rounds.
  await page.getByText(/0 votes · 3 skipped/).waitFor();
  assert.equal(await page.getByText(/Missing image/).count(), 0);
  assert.deepEqual(reads, ["First", "Second", "Second"]);
});

test("a delayed pairing response cannot replace a connection test QR", async (t) => {
  const pending = Promise.withResolvers<void>();
  const { page, click } = await fixture(t, async (action) => {
    if (action === "network") return { port: 3000, addresses: ["10.1.1.1"] };
    if (action === "pair") {
      await pending.promise;
      return { key: "SECRET" };
    }
  });
  await click("Connect");
  await click("Pair device");
  await click("Test connection");
  const complete = page.waitForResponse("**/api/pair");
  pending.resolve();
  await (await complete).finished();
  await page.getByAltText("Scan QR code").waitFor();
  assert.equal(
    await page.locator(".network div").innerText(),
    "http://10.1.1.1:3000/api/check",
  );
});

test("practice retains its starting quiz during a delayed refresh", async (t) => {
  const pending = Promise.withResolvers<void>();
  let reads = 0;
  const { page, click } = await fixture(t, async (action) => {
    if (action === "library" && ++reads === 2) {
      await pending.promise;
      return { ...library, quizzes: [starters[1]] };
    }
  });
  await click("Refresh library");
  await click("Practice");
  const complete = page.waitForResponse("**/api/library");
  pending.resolve();
  await (await complete).finished();
  await page.getByRole("heading").waitFor();
  assert.equal(
    await page.getByRole("heading").innerText(),
    quiz.questions[0].prompt,
  );
});

test("reports show response times and tied fastest correct votes only for timed scoring rounds", async (t) => {
  const question = { ...quiz.questions[0], correct: [0] };
  const summary = {
    id: "latest",
    title: "Quiz",
    date: "2000-01-01",
    ranks: [],
  };
  const voted = { name: "Sam", points: 920, answer: [0] };
  const timed = { ...voted, elapsedMs: 1240 };
  const miss = { name: "Bo", points: 0, answer: [1], elapsedMs: 0 };
  const rounds = [
    {
      question,
      results: [
        miss,
        timed,
        { ...timed, name: "Ana" },
        { ...timed, name: "Lee", elapsedMs: 1250 },
      ],
    },
    { question, results: [voted] },
    { question, results: [miss] },
    { question, results: [voted, { ...timed, name: "Timed" }] },
    ...["anonymous", "poll", "rating", "cloud"].map((type) => ({
      question: { ...question, type, correct: [] },
      results: [{ ...timed, answer: type === "cloud" ? "Blue" : [1] }],
    })),
  ];
  const { page, click } = await fixture(t, (action) =>
    action === "report"
      ? { ...summary, rounds }
      : { ...library, reports: [summary] },
  );
  await click("Reports");
  const groups = page.locator("details.sheet > details");
  for (let i = 0; i < rounds.length; i++)
    await groups.nth(i).locator("summary").click();
  const first = groups.first();
  assert.equal(
    await first.getByText("Fastest correct", { exact: true }).count(),
    2,
  );
  for (const name of ["Sam", "Ana"])
    assert.match(
      await first.locator("div").filter({ hasText: name }).innerText(),
      /920 pts.*1\.24 s.*Fastest correct/,
    );
  assert.match(
    await first.locator("div").filter({ hasText: "Lee" }).innerText(),
    /1\.25 s/,
  );
  assert.doesNotMatch(await groups.nth(1).innerText(), /Fastest|\d+\.\d+ s/);
  assert.match(await groups.nth(2).innerText(), /0 pts.*0\.00 s/);
  assert.doesNotMatch(await groups.nth(2).innerText(), /Fastest/);
  assert.doesNotMatch(await groups.nth(3).innerText(), /Fastest/);
  for (let i = 4; i < rounds.length; i++)
    assert.doesNotMatch(await groups.nth(i).innerText(), /Fastest|pts|1\.24 s/);
  assert.doesNotMatch(await groups.nth(4).innerText(), /Sam/);
});

test("a report names the winners of a popular vote and the points they gave", async (t) => {
  const summary = { id: "v", title: "Votes", date: "2000-01-01", ranks: [] };
  const question = { ...quiz.questions[0], type: "popular", correct: [0, 1] };
  const [first, second] = question.options.map(({ text }) => text);
  const results = [
    { name: "Sam", points: 1000, answer: [0] },
    { name: "Bo", points: 1000, answer: [1] },
  ];
  const { page, click } = await fixture(t, (action) =>
    action === "report"
      ? { ...summary, rounds: [{ question, results, participants: 3 }] }
      : { ...library, reports: [summary] },
  );
  await click("Reports");
  const round = page.locator("details.sheet > details");
  await round.locator("summary").click();
  const text = await round.innerText();
  assert.match(text, /2 votes · 1 skipped/);
  assert.ok(text.includes(`Most votes · ${first} + ${second}`), text);
  assert.ok(text.includes(`Sam · ${first} · 1000 pts`), text);
  assert.doesNotMatch(text, /correct|wrong|Answer ·/i);
});

test("practice rewards consecutive correct answers, ignores polls and resets on mistakes", async (t) => {
  const q = { ...quiz.questions[0], correct: [0] };
  const pack = {
    ...quiz,
    questions: [q, { ...q, type: "poll", correct: [] }, q, q, q],
  };
  const { page, click } = await fixture(t, () => ({
    ...library,
    quizzes: [pack],
  }));
  await click("Practice");
  for (const [i, answer] of [0, 0, 0, 1, 0].entries()) {
    await page.locator(".vote-tile").nth(answer).click();
    const text = await page.locator("main").innerText();
    if (i === 1) assert.doesNotMatch(text, /pts|in a row/);
    else if (i === 3) assert.match(text, /Your answer/);
    else assert.match(text, /\+1000 pts/);
    assert.equal(text.includes("2 correct in a row"), i === 2);
    await click(i === 4 ? "Finish" : "Next");
  }
  await page.getByText("3000 points").waitFor();
  await click("Library");
  await click("Flashcards");
  await click("Show answer");
  assert.doesNotMatch(
    await page.locator("main").innerText(),
    /pts|in a row|Your answer/,
  );
});

test("game startup blocks competing navigation and restores controls on timeout", async (t) => {
  const { page, click } = await fixture(t, () => library);
  await page.clock.install();
  await page.reload();
  await click("Start game");
  for (const name of ["Reports", "Edit quiz", "Start game"]) {
    assert.equal(
      await page.getByRole("button", { name, exact: true }).isVisible(),
      false,
    );
  }
  await page.clock.fastForward(6000);
  await page.getByRole("button", { name: "Start game", exact: true }).waitFor();
});

test("a report shows the animals of its players, and an older one does without", async (t) => {
  const report = (id: string, animal?: string) => ({
    id,
    title: "Night " + id,
    date: "2026-12-26T20:00:00.000Z",
    ranks: [{ name: "Ari", score: 900, ...(animal && { animal }) }],
  });
  const reports = [report("2", "fox"), report("1"), report("0", "unicorn")];
  const { page, click } = await fixture(t, (action) =>
    action === "report"
      ? { ...reports[0], rounds: [] }
      : { ...library, reports },
  );
  await click("Reports");
  for (const [i, count] of [1, 0, 0].entries()) {
    // The first sheet compares reports.
    const sheet = page.locator("details.sheet").nth(i + 1);
    if (i) await sheet.locator("summary").first().click();
    const place = sheet.getByRole("listitem");
    assert.equal(await place.innerText(), "Ari · 900 pts");
    assert.equal(await place.locator(".critter").count(), count);
  }
});

test("reports distinguish multiple answers from an ordered sequence", async (t) => {
  const summary = {
    title: "Answers",
    id: "options",
    date: "2000-01-01",
    ranks: [],
  };
  const question = {
    ...quiz.questions[0],
    options: [{ text: "East" }, { text: "West" }],
    correct: [1, 0],
  };
  const rounds = ["multi", "order"].map((type) => ({
    question: { ...question, type },
    results: [],
  }));
  const { page, click } = await fixture(t, (action) =>
    action === "report"
      ? { ...summary, rounds }
      : { ...library, reports: [summary] },
  );
  await click("Reports");
  const items = page.locator("details.sheet > details");
  for (const [i, text] of ["West + East", "West → East"].entries()) {
    const item = items.nth(i);
    await item.locator("summary").click();
    assert.equal(await item.locator("p").innerText(), "Answer · " + text);
    assert.equal(
      await item.locator(".stats").innerText(),
      "0 votes · 0 correct · 0 wrong",
    );
  }
});

test("first save survives a refresh error in an empty library and can be refreshed manually", async (t) => {
  let reads = 0;
  const { page, click } = await fixture(t, (action) => {
    if (action === "save") return { id: "saved", version: "v1" };
    if (action === "library") {
      if (++reads === 1)
        return { ...library, warnings: [], quizzes: [], versions: {} };
      if (reads === 2) return Error("Interrupted");
      return {
        ...library,
        warnings: [],
        quizzes: [{ ...quiz, title: "Newer shared version" }],
      };
    }
  });
  await click("Import or paste");
  await page.getByLabel("Paste questions").fill("Capital?\n* Vienna\nParis");
  await click("Insert questions");
  await page.getByLabel("Quiz title").fill("First quiz");
  await click("Save quiz");
  await page.getByRole("alert").filter({ hasText: "Quiz saved" }).waitFor();
  assert.equal(await page.locator(".cover h2").innerText(), "First quiz");
  await click("Refresh library");
  await page.getByRole("heading", { name: "Newer shared version" }).waitFor();
});

test("moonlit cover leaves the title and play control clear on phone and desktop", async (t) => {
  const { page } = await fixture(t, () => ({
    ...library,
    warnings: [],
    quizzes: [
      {
        ...quiz,
        title: "Around the world in seventy questions about islands and cities",
        theme: "#ffffff",
      },
    ],
  }));
  for (const width of [320, 390, 760, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    const owl = await page.locator(".cover .show-owl").boundingBox();
    const play = await page
      .getByRole("button", { name: "Start game" })
      .boundingBox();
    const title = await page.locator(".cover h2").boundingBox();
    assert.ok(owl && play && title);
    assert.ok(title.x + title.width <= owl.x + 1);
    assert.ok(play.x + play.width <= owl.x + 1 || play.y >= owl.y + owl.height);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
});

test("active navigation stays readable on hover and the cover has an opaque fallback", async (t) => {
  const { page } = await fixture(t, () => library);
  const current = page.locator(".bar [aria-current=true]");
  const background = () =>
    current.evaluate((el) => getComputedStyle(el).backgroundColor);
  const active = await background();
  await current.hover();
  assert.equal(await background(), active);
  assert.equal(
    await page
      .locator(".cover")
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    "rgb(9, 42, 48)",
  );
  assert.equal(
    await page
      .locator(".nightscape")
      .evaluate((el) => el.getAnimations({ subtree: true }).length),
    0,
  );
});

async function checkAnswers(page: Page) {
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download answers (CSV)" }).click();
  const file = await downloading;
  assert.equal(file.suggestedFilename(), "quiz-night-answers-2.csv");
  const text = readFileSync(await file.path(), "utf8");
  const [header, row, end] = text.split("\r\n");
  assert.equal(header, "\uFEFFQuestion,Player,Answer,Points,Seconds");
  assert.match(row, /^"Which city.*","Anonymous","[^"]+",,$/);
  assert.equal(end, "");
}

test("the selected report downloads standings with tied places, or every answer, on phone and desktop", async (t) => {
  const reports = [
    {
      id: "1",
      title: "Other game",
      date: "2026-01-01",
      ranks: [{ name: "Other player", score: 500 }],
    },
    {
      id: "2",
      title: "Friday night",
      date: "2026-01-02",
      ranks: [
        { name: "Åsa", score: 900 },
        { name: "Bo", score: 900 },
        { name: "Liv", score: 450 },
      ],
    },
  ];
  const { page, click } = await fixture(t, (action, body) =>
    action === "report"
      ? {
          ...reports.find((r) => r.id === body.id),
          rounds: [
            {
              question: {
                ...quiz.questions[0],
                type: "anonymous",
                correct: [],
              },
              results: [{ answer: [0], points: 0 }],
              participants: 1,
            },
          ],
        }
      : { ...library, reports },
  );
  await click("Reports");
  await page.locator("summary").filter({ hasText: "Friday night" }).click();
  const button = page.getByRole("button", { name: "Download standings (CSV)" });
  await button.waitFor();
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    const downloading = page.waitForEvent("download");
    await button.click();
    const file = await downloading;
    assert.equal(file.suggestedFilename(), "quiz-night-standings-2.csv");
    assert.equal(
      readFileSync(await file.path(), "utf8"),
      '\uFEFFPlace,Player,Points\r\n1,"Åsa",900\r\n1,"Bo",900\r\n3,"Liv",450\r\n',
    );
    await checkAnswers(page);
  }
});
