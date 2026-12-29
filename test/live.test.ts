import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { chromium, type Page } from "playwright";
import { wide } from "./photo.ts";
import { setup } from "./stage.ts";
import type { Rank } from "../src/types.ts";

test("mobile controls submit exactly one answer with the expected shape", async (t) => {
  const page = await setup(t);
  const click = (text: string) =>
    page.getByRole("button", { name: new RegExp(text) }).click();
  const votes = () => page.evaluate("window.votes");
  await page.evaluate("window.show('single',2)");
  await click("Paris");
  assert.deepEqual(await votes(), [[1]]);
  await page.evaluate("window.show('multi',4)");
  await click("Tokyo");
  await click("Rome");
  assert.deepEqual(await votes(), []);
  await click("Submit");
  assert.deepEqual(await votes(), [[3, 0]]);
  await page.evaluate("window.show('order')");
  await click("London");
  await click("Paris");
  await click("Rome");
  await click("Submit");
  assert.deepEqual(await votes(), [[2, 1, 0]]);
  await page.evaluate("window.show('number',0)");
  await page.locator("input").fill("-3.5");
  await click("Submit");
  assert.deepEqual(await votes(), ["-3.5"]);
  for (const type of ["text", "cloud", "open"]) {
    await page.evaluate((type) => (window as any).show(type, 0), type);
    // Only a number has its comma and its long minus changed.
    await page.getByLabel("Your answer").fill("  3,5  −  1,5  ");
    await click("Submit");
    assert.deepEqual(await votes(), ["3,5 − 1,5"]);
  }
  for (const type of ["boolean", "picture", "poll", "anonymous", "popular"]) {
    await page.evaluate((type) => (window as any).show(type, 2), type);
    await click("Rome");
    assert.deepEqual(await votes(), [[0]]);
    if (type === "picture") {
      assert.equal(await page.locator(".vote-tile img").count(), 2);
      assert.equal(await page.evaluate(() => document.body.scrollWidth), 360);
    }
  }
  await page.evaluate("window.show('rating',0)");
  await click("5");
  assert.deepEqual(await votes(), [[5]]);
  await page.evaluate("window.show('multi',4)");
  await page
    .locator(".vote-tile span")
    .first()
    .evaluate((el) => (el.textContent = "L".repeat(120)));
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 360);
  await page.evaluate("window.show('number',0)");
  await page.locator("input").fill("1e");
  assert.equal(
    await page.getByRole("button", { name: "Submit" }).isDisabled(),
    true,
  );
  await page.locator("input").fill("9007199254740993");
  await click("Submit");
  assert.deepEqual(await votes(), ["9007199254740993"]);
});

test("lobby, question and podium fit an HD TV without scrolling", async (t) => {
  const page = await setup(t);
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const phase of ["lobby", "question", "finished"]) {
    await page.evaluate((phase) => (window as any).tv(phase), phase);
    if (phase === "question")
      assert.equal(await page.locator(".vote-tile").count(), 4);
    if (phase === "finished")
      assert.equal(await page.locator(".live-podium strong").count(), 3);
    assert.equal(
      await page.evaluate(() => document.body.scrollWidth),
      1280,
      phase,
    );
    assert.ok(
      await page.evaluate(() => document.body.scrollHeight <= 720),
      phase,
    );
  }
});

const results = Array.from({ length: 7 }, (_, i) => ({
  name: "P" + i,
  points: i < 5 ? 700 : 0,
  answer: i < 5 ? [1, 0] : [1],
}));
const image =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='500' height='400'%3E%3Crect width='500' height='400' fill='%23ff9955'/%3E%3C/svg%3E";
const picture = {
  type: "picture",
  prompt: "Which of these four cities is the capital of France?",
  image,
  correct: [1],
  options: ["Rome", "Paris", "Oslo", "Tokyo"].map((text) => ({ text, image })),
};
test("TV shows scores including skips, with eight ranks visible and no scroll at HD and Full HD", async (t) => {
  const page = await setup(t);
  for (const width of [1280, 1920]) {
    const height = (width * 9) / 16;
    await page.setViewportSize({ width, height });
    for (const phase of ["question", "results", "finished"]) {
      await page.evaluate(
        ({ phase, question, results }) =>
          (window as any).tv(phase, {
            question,
            results,
            count: 7,
            theme: "#ffffff",
          }),
        { phase, question: picture, results },
      );
      await page.evaluate(() =>
        Promise.all(Array.from(document.images, (i) => i.decode())),
      );
      if (phase === "results") {
        assert.match(
          await page.locator("body").innerText(),
          /5 correct · 2 wrong · 1 skipped/,
        );
        assert.equal(await page.locator(".live-board li").count(), 8);
        assert.ok(
          await page
            .locator(".live-board ol")
            .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
        );
      }
      assert.ok(
        (await page.evaluate(() => document.body.scrollHeight)) <= height,
        phase + " at " + width,
      );
    }
  }
});
test("mobile reveal separates people from selections, gives personal feedback and respects the frozen roster", async (t) => {
  const page = await setup(t);
  for (const type of [
    "multi",
    "order",
    "single",
    "boolean",
    "picture",
    "text",
    "number",
    "anonymous",
    "poll",
    "rating",
    "cloud",
    "open",
  ]) {
    const scored = !["anonymous", "poll", "rating", "cloud", "open"].includes(
      type,
    );
    const question = { ...picture, type, correct: scored ? [1, 0] : [] };
    if (["text", "number", "cloud", "open", "rating"].includes(type))
      question.options = [];
    await page.evaluate(
      (patch) => (window as any).tv("results", patch, false),
      {
        question,
        results,
        participants: 7,
        count: 7,
        me: { name: "P0", score: 700 },
      },
    );
    const body = await page.locator("body").innerText();
    if (scored) {
      assert.match(body, /5 correct · 2 wrong · 0 skipped/);
      assert.match(body, /Correct.*\+700 points/);
    } else {
      assert.match(body, /7 responses · 0 skipped/);
      assert.doesNotMatch(body, /correct|wrong/i);
    }
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 360);
  }
  for (const [name, summary, feedback] of [
    ["P5", "5 correct · 2 wrong · 1 skipped", "Wrong"],
    ["P7", "0 correct · 0 wrong · 8 skipped", "Skipped"],
  ]) {
    await page.evaluate(
      (patch) => (window as any).tv("results", patch, false),
      {
        question: picture,
        results: name === "P5" ? results : [],
        me: { name, score: 0 },
      },
    );
    const body = await page.locator("body").innerText();
    assert.ok(body.includes(summary));
    assert.ok(body.includes(feedback + " · 0 points"));
  }
});
test("host actions send the exact stage displayed, including end", async (t) => {
  const page = await setup(t);
  await page.evaluate("window.tv('question')");
  await page.getByRole("button", { name: "Reveal answers" }).click();
  await page.evaluate("window.tv('finished')");
  await page.getByRole("button", { name: "Finish" }).click();
  assert.deepEqual(
    await page.evaluate("window.calls.slice(-2)"),
    ["question", "finished"].map((phase, index) => ({
      event: index ? "end" : "next",
      params: { pin: "123456", index: 0, phase },
    })),
  );
});
test("phone retries lost join acknowledgement with the same identity, and applies roster changes", async (t) => {
  const page = await setup(t);
  await page.evaluate("window.tv(null,{},false)");
  await page.getByLabel("Nickname").fill("Mimi");
  await page.getByRole("button", { name: "Join game" }).click();
  await page.evaluate("window.fire('disconnect');window.fire('connect')");
  const calls =
    await page.evaluate<{ params: { joinKey: string } }[]>("window.calls");
  assert.equal(calls.length, 2);
  assert.match(calls[0].params.joinKey, /^[a-f0-9]{32}$/);
  assert.deepEqual(calls[1], calls[0]);
  await page.evaluate(
    "window.tv('lobby',{},false);window.fire('progress',{ranks:[{name:'Pat',score:0}]})",
  );
  assert.match(await page.locator("body").innerText(), /1 joined/);
});

test("host reconnect after game shutdown offers a way back to the library", async (t) => {
  const page = await setup(t);
  await page.evaluate(
    "window.tv('question'); window.error='Game unavailable'; window.fire('disconnect'); window.fire('connect')",
  );
  assert.match(await page.locator("body").innerText(), /Back to library/);
});
test("nickname errors are actionable, disconnected and expired rounds block votes", async (t) => {
  const page = await setup(t);
  await page.evaluate(
    "window.tv(null,{},false);window.error='That name is taken'",
  );
  await page.getByLabel("Game PIN").fill("123 456");
  await page.getByLabel("Nickname").fill("Kit");
  await page.getByRole("button", { name: "Join game" }).click();
  assert.match(await page.getByRole("alert").innerText(), /That name is taken/);
  await page.getByLabel("Nickname").fill("Kiki");
  assert.equal(await page.getByRole("alert").count(), 0);
  await page.evaluate(
    "window.tv('question',{},false);window.fire('disconnect')",
  );
  assert.equal(await page.locator(".vote-tile").first().isDisabled(), true);
  await page.evaluate(
    "window.fire('connect');window.tv('question',{deadline:1},false)",
  );
  await page.getByText(/Time’s up/).waitFor();
  assert.equal(await page.locator(".vote-tile").count(), 0);
});

async function showPictureStandings(page: Page, phase: string, ranks: Rank[]) {
  await page.evaluate(
    ({ phase, ranks, picture }) =>
      (window as any).tv(phase, {
        ranks,
        question: picture,
        results: [],
        count: 0,
      }),
    { phase, ranks, picture },
  );
  await page.evaluate(() =>
    Promise.all(Array.from(document.images, (img) => img.decode())),
  );
}

async function assertTVHeight(page: Page, message = "no TV scroll") {
  assert.ok(
    await page.evaluate(() => document.body.scrollHeight <= innerHeight + 1),
    message,
  );
}

test("TV fits 20 standings, pages larger games and handles equal scores", async (t) => {
  const page = await setup(t);
  for (const width of [1280, 1920]) {
    const height = (width * 9) / 16;
    await page.setViewportSize({ width, height });
    for (const phase of ["results", "finished"]) {
      for (const count of [20, 100]) {
        const ranks = Array.from({ length: count }, (_, i) => ({
          name: "Player " + (i + 1),
          score: i < 2 ? 10000 : 9999 - i,
        }));
        await showPictureStandings(page, phase, ranks);
        const list = page.locator(".live-board ol");
        const fits = async () => {
          assert.ok(
            await list.evaluate(
              (el) =>
                el.scrollHeight <= el.clientHeight + 1 &&
                el.scrollWidth <= el.clientWidth + 1,
            ),
            "all rows fit",
          );
          await assertTVHeight(
            page,
            "no TV scroll " + phase + " " + width + " " + count,
          );
        };
        await fits();
        if (phase === "results")
          assert.deepEqual(
            await page
              .locator(".live-board li")
              .evaluateAll((els) =>
                els.slice(0, 3).map((el) => (el as HTMLLIElement).value),
              ),
            [1, 1, 3],
          );
        else
          assert.deepEqual(
            await page.locator(".live-podium b").allTextContents(),
            ["1", "1", "3"],
          );
        if (count === 100) {
          const next = page.getByRole("button", { name: "Next standings" });
          for (let i = 0; i < 4; i++) await next.click();
          await page.getByText("Player 100", { exact: true }).waitFor();
          await fits();
          assert.ok(await next.isDisabled());
          for (let i = 0; i < 4; i++)
            await page
              .getByRole("button", { name: "Previous standings" })
              .click();
        }
      }
    }
  }
});
test("a phone shows its owner's position even in a room of 100", async (t) => {
  const page = await setup(t);
  const ranks = Array.from({ length: 100 }, (_, i) => ({
    name: "P" + i,
    score: 100 - i,
  }));
  await page.evaluate(
    ({ ranks, picture }) =>
      (window as any).tv(
        "results",
        { ranks, me: ranks.at(-1), question: picture, results: [] },
        false,
      ),
    { ranks, picture },
  );
  assert.match(await page.locator("header").innerText(), /#100 of 100/);
});

function guestList(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    name: "LongNicknameNumber".padEnd(21, "W") + String(i + 1).padStart(3, "0"),
    score: 100000 - i,
  }));
}

test("TV lobby cannot start empty, and scales from one player to 100", async (t) => {
  const page = await setup(t);
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const count of [0, 1, 8, 10, 11, 20, 21, 22, 23, 24, 99, 100]) {
    await page.evaluate(
      (ranks) => (window as any).tv("lobby", { ranks }),
      guestList(count),
    );
    assert.equal(
      await page.getByRole("button", { name: "Start quiz" }).isDisabled(),
      count === 0,
    );
    assert.equal(await page.locator(".live-roster span").count(), count);
    assert.ok(
      await page.evaluate(
        () =>
          document.body.scrollHeight <= innerHeight &&
          document.body.scrollWidth <= innerWidth,
      ),
      "lobby " + count,
    );
  }
});
test("TV long names and large scores fit with every page size", async (t) => {
  const page = await setup(t);
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: (width * 9) / 16 });
    for (const count of [1, 8, 10, 11, 20, 21, 22, 23, 24, 99, 100]) {
      for (const phase of ["results", "finished"]) {
        await showPictureStandings(page, phase, guestList(count));
        const problem = await page.evaluate(() => {
          const list = document.querySelector(".live-board ol");
          if (document.body.scrollHeight > innerHeight + 1)
            return "TV overflow";
          if (list && list.scrollHeight > list.clientHeight + 1)
            return "rank list overflow";
          for (const row of document.querySelectorAll(".live-board li")) {
            if (
              !(row as HTMLElement).innerText.startsWith(
                row.querySelector("span")!.textContent!,
              )
            )
              return "missing name";
            const score = row.querySelector("strong")!.getBoundingClientRect();
            const name = row.querySelector("span")!.getBoundingClientRect();
            if (score.top >= name.bottom || name.right > score.left + 1)
              return "name and score overlap or wrap";
          }
        });
        assert.equal(
          problem,
          undefined,
          [width, count, phase, problem].join(" "),
        );
      }
    }
  }
});
test("TV short last pages use full-width rows and preserve their first rank", async (t) => {
  const page = await setup(t);
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const count of [21, 22, 23, 24, 30]) {
    for (const phase of ["results", "finished"]) {
      await page.evaluate(
        ({ phase, ranks }) => (window as any).tv(phase, { ranks, results: [] }),
        { phase, ranks: guestList(count) },
      );
      await page.getByRole("button", { name: "Next standings" }).click();
      assert.equal(await page.locator(".live-board li").count(), count - 20);
      assert.equal(
        await page
          .locator(".live-board li")
          .first()
          .evaluate((row) => (row as HTMLLIElement).value),
        21,
      );
      assert.ok(
        await page
          .locator(".live-board li")
          .first()
          .evaluate(
            (row) => row.clientWidth > row.parentElement!.clientWidth * 0.75,
          ),
      );
      await assertTVHeight(page);
    }
  }
});
test("small phone finds its own page after dropout, with long answers and names", async (t) => {
  const page = await setup(t);
  await page.setViewportSize({ width: 320, height: 568 });
  const ranks = guestList(100);
  const question = {
    ...picture,
    options: picture.options.map((o) => ({ ...o, text: o.text.repeat(24) })),
  };
  const state = { ranks, me: ranks[99], question, results: [] };
  await page.evaluate(
    (state) => (window as any).tv("question", state, false),
    state,
  );
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 320);
  await page.evaluate("window.fire('disconnect')");
  assert.ok(await page.locator(".vote-tile").first().isDisabled());
  await page.evaluate("window.fire('connect')");
  for (const phase of ["results", "finished"]) {
    await page.evaluate(
      ({ phase, state }) => (window as any).tv(phase, state, false),
      { phase, state },
    );
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 320);
    assert.match(await page.locator("header").innerText(), /#100 of 100/);
    assert.ok((await page.locator(".live-board li").count()) <= 20);
    assert.equal(await page.locator(".live-board li.mine").count(), 1);
    await page.getByRole("button", { name: "Previous standings" }).click();
    assert.equal(await page.locator(".live-board li.mine").count(), 0);
    await page.getByRole("button", { name: "Next standings" }).click();
    assert.equal(await page.locator(".live-board li.mine").count(), 1);
  }
});

test("TV long answer alternatives keep all results and the host controls onscreen", async (t) => {
  const page = await setup(t);
  const question = {
    ...picture,
    options: picture.options.map((o) => ({
      ...o,
      text: (o.text + " is a great city to visit. ").repeat(5).slice(0, 120),
    })),
  };
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: (width * 9) / 16 });
    for (const phase of ["question", "results"]) {
      await page.evaluate(
        ({ phase, question, ranks }) =>
          (window as any).tv(phase, { question, ranks, results: [] }),
        { phase, question, ranks: guestList(100) },
      );
      await page.evaluate(() =>
        Promise.all(Array.from(document.images, (img) => img.decode())),
      );
      await assertTVHeight(page, phase + " at " + width);
      assert.equal(
        await page
          .locator(phase === "question" ? ".vote-tile" : ".live-bar")
          .count(),
        4,
      );
    }
  }
});
test("dense TV podium digits fit their steps and long names retain distinctive endings", async (t) => {
  const page = await setup(t);
  await page.setViewportSize({ width: 1280, height: 720 });
  const ranks = guestList(100);
  await page.evaluate(
    (ranks) => (window as any).tv("finished", { ranks }),
    ranks,
  );
  assert.ok(
    await page
      .locator(".live-podium b")
      .evaluateAll((steps) =>
        steps.every((step) => step.scrollHeight <= step.clientHeight + 1),
      ),
    "podium digit within step",
  );
  await page.evaluate(
    (ranks) => (window as any).tv("results", { ranks, results: [] }),
    ranks,
  );
  const names = page.locator(".live-board li span[title]");
  assert.equal(await names.count(), 20);
  assert.ok(
    await names.evaluateAll((items) =>
      items.every((item) => {
        const range = new Range();
        const text = item.lastChild!;
        range.setStart(text, text.textContent!.length - 3);
        range.setEndAfter(text);
        return (
          range.getBoundingClientRect().right <=
          item.getBoundingClientRect().right + 1
        );
      }),
    ),
    "distinguishing suffix remains visible",
  );
});

async function assertStandingsFit(page: Page, host: boolean) {
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  if (host) await assertTVHeight(page);
}

test("TV and phone announce rank changes without changing the score text or hiding long names", async (t) => {
  const page = await setup(t);
  const ranks = guestList(100).map((r, i) => ({
    ...r,
    movement: [99, -1, 0, undefined][i % 4],
  }));
  for (const width of [320, 1280, 1920]) {
    const host = width > 320;
    await page.setViewportSize({
      width,
      height: host ? (width * 9) / 16 : 568,
    });
    const patch = {
      ranks,
      me: host ? undefined : ranks[0],
      question: picture,
      results: [],
    };
    await page.evaluate(
      ({ patch, host }) => (window as any).tv("results", patch, host),
      { patch, host },
    );
    const rows = page.locator(".live-board li");
    assert.equal(await rows.count(), host ? 20 : 10);
    for (const [index, name] of [
      "Up 99 places",
      "Down 1 place",
      "No change",
    ].entries()) {
      const badge = rows.nth(index).getByRole("img", { name, exact: true });
      assert.equal(await badge.count(), 1, name);
      const style = await badge.evaluate((el) => ({
        text: getComputedStyle(el, "::after").content,
        animation: getComputedStyle(el).animationName,
      }));
      assert.equal(style.animation === "none", index === 2);
      if (index !== 2)
        assert.equal(style.text, '"' + Math.abs(ranks[index].movement!) + '"');
    }
    assert.equal(await rows.nth(3).locator(".rank-change").count(), 0);
    for (const [i, text] of (await rows.allInnerTexts()).entries())
      assert.equal(
        text.replaceAll(/\s/g, ""),
        ranks[i].name + ranks[i].score.toLocaleString("en-US"),
      );
    await assertStandingsFit(page, host);
    await page.evaluate(
      ({ patch, host }) => (window as any).tv("finished", patch, host),
      { patch, host },
    );
    assert.equal(await page.locator(".live-podium .rank-change").count(), 3);
    await assertStandingsFit(page, host);
  }
});

test("podium counts down to first place, celebrates tied winners together and respects reduced motion", async (t) => {
  const page = await setup(t);
  const ranks = guestList(8);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(
    (ranks) => (window as any).tv("finished", { ranks }),
    ranks,
  );
  const steps = page.locator(".live-podium > div");
  const delays = await steps.evaluateAll((els) =>
    els.map((el) => parseFloat(getComputedStyle(el).animationDelay)),
  );
  assert.ok(delays[0] > delays[1] && delays[1] > delays[2]);
  assert.ok(await page.locator(".board-confetti").isVisible());
  const tied = ranks.map((r, i) => ({
    ...r,
    score: i < 4 ? 100000 : r.score,
    movement: i,
  }));
  await page.evaluate(
    (ranks) => (window as any).tv("finished", { ranks }),
    tied,
  );
  const styles = await steps.evaluateAll((els) =>
    els.map((el) => [
      getComputedStyle(el).animationDelay,
      getComputedStyle(el.querySelector("b")!).height,
    ]),
  );
  assert.deepEqual(styles, [styles[0], styles[0], styles[0]]);
  assert.equal(
    await page
      .locator('.live-podium [data-place="1"] svg.lucide-trophy')
      .count(),
    3,
  );
  assert.equal(
    await page.locator('.live-board li[value="1"] .lucide-trophy').count(),
    1,
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.ok(await page.locator(".board-confetti").isHidden());
  assert.ok(
    await page
      .locator(".live-board")
      .evaluate((el) => el.getAnimations({ subtree: true }).length === 0),
  );
});

const revealRanks = [
  { name: "Ari", score: 2200, streak: 3, movement: 2 },
  { name: "Bo", score: 2100, streak: 0, movement: -1 },
  { name: "Cleo", score: 1100, streak: 1, movement: 0 },
  { name: "Dee", score: 0, streak: 0 },
];
const revealRound = {
  question: { ...picture, type: "single", seconds: 20, correct: [1] },
  ranks: revealRanks,
  participants: 4,
  count: 3,
  results: [
    { name: "Ari", points: 970, answer: [1], elapsedMs: 1200 },
    { name: "Bo", points: 0, answer: [0], elapsedMs: 800 },
    { name: "Cleo", points: 510, answer: [1], elapsedMs: 19600 },
  ],
};
test("the lock is suspense only and the spotlight celebrates real speed, streaks and movement", async (t) => {
  const p = await setup(t);
  for (const host of [true, false]) {
    await p.evaluate(
      ({ demo, host }) => (window as any).tv("locked", demo, host),
      { demo: { ...revealRound, me: host ? undefined : revealRanks[0] }, host },
    );
    const locked = await p.locator("main").innerText();
    assert.match(locked, /Answers locked/i);
    assert.doesNotMatch(
      locked,
      /Paris|Rome|Correct|Leaderboard|Next question|Show podium/i,
    );
    await p.evaluate(
      ({ demo, host }) => (window as any).tv("spotlight", demo, host),
      { demo: { ...revealRound, me: host ? undefined : revealRanks[0] }, host },
    );
    const stage = await p.locator(".reveal-stage").innerText();
    assert.match(stage, /1.20 s/);
    assert.match(stage, /Fastest/i);
    assert.match(stage, /2 places/);
    if (host) assert.match(stage, /Paris/);
    else {
      assert.match(stage, /3 in a row/);
      assert.match(stage, /Correct!/);
      await p.getByText(/\+970/).first().waitFor();
    }
    assert.equal(await p.locator(".live-board, footer button").count(), 0);
  }
});
test("phones show wrong, late correct, no response and unscored verdicts without false kudos", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 320, height: 640 });
  await p.emulateMedia({ reducedMotion: "reduce" });
  const phase = async (data: object) => {
    await p.evaluate(
      (data) => (window as any).tv("spotlight", data, false),
      data,
    );
    const stage = p.locator(".reveal-stage");
    assert.equal(await stage.count(), 1);
    assert.ok(await p.evaluate(() => document.body.scrollWidth <= 320));
    assert.equal(
      await stage.evaluate((el) => el.getAnimations({ subtree: true }).length),
      0,
    );
    return stage.innerText();
  };
  const wrong = await phase({ ...revealRound, me: revealRanks[1] });
  assert.match(wrong, /Not quite/);
  assert.match(wrong, /Down 1 place/i);
  assert.match(wrong, /Paris/);
  assert.doesNotMatch(wrong, /Fastest/i);
  const late = await phase({ ...revealRound, me: revealRanks[2] });
  assert.match(late, /Just in time/);
  assert.match(late, /19.60 s/);
  const missed = await phase({ ...revealRound, me: revealRanks[3] });
  assert.match(missed, /No answer/);
  assert.doesNotMatch(missed, /Fastest|in a row/);
  for (const type of ["poll", "anonymous", "cloud", "open", "rating"]) {
    const open = await phase({
      ...revealRound,
      me: revealRanks[0],
      question: { ...revealRound.question, type, correct: [] },
      results: [
        { answer: ["cloud", "open"].includes(type) ? "Good" : [1], points: 0 },
      ],
    });
    assert.doesNotMatch(
      open,
      /Correct|Wrong|Fastest|points|streak|in a row|places|Ari/,
    );
  }
});
test("phone verdict hides both the pick and the key, surveys stay neutral", async (t) => {
  const p = await setup(t);
  for (const type of [
    "single",
    "multi",
    "anonymous",
    "poll",
    "cloud",
    "open",
    "rating",
  ]) {
    const patch = {
      ...revealRound,
      me: revealRanks[0],
      question: { ...revealRound.question, type, correct: [] },
      myCorrect: type === "single",
      voted: true,
    };
    await p.evaluate(
      (data) => (window as any).tv("question", data, false),
      patch,
    );
    const status = await p.locator("[role=status]").innerText();
    assert.match(status, /Answer received/);
    assert.doesNotMatch(
      await p.locator("main").innerText(),
      /Rome|Paris|Your pick/i,
    );
    const survey = !["single", "multi"].includes(type);
    assert.equal(await p.locator(".live-prompt img").count(), survey ? 1 : 0);
    if (survey) assert.doesNotMatch(status, /correct|not quite/i);
    else assert.match(status, type === "single" ? /Correct!/ : /Not quite!/);
  }
});

test("room ratings are labelled as averages and highlights stay within a small phone", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 320, height: 568 });
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.evaluate((data) => (window as any).tv("spotlight", data, false), {
    ...revealRound,
    me: revealRanks[0],
    question: {
      type: "rating",
      prompt: "How was it?",
      options: [],
      correct: [],
    },
    results: [
      { answer: [1], points: 0 },
      { answer: [5], points: 0 },
    ],
  });
  assert.match(await p.locator(".stage-copy").innerText(), /Room average/);
  assert.match(await p.locator(".stage-copy h1").innerText(), /3.0 out of 5/);
  for (const patch of [
    { ...revealRound, me: revealRanks[0] },
    {
      ...revealRound,
      me: revealRanks[1],
      question: {
        ...revealRound.question,
        type: "text",
        correct: "a".repeat(180),
        options: [],
      },
    },
    {
      ...revealRound,
      me: { ...revealRanks[1], name: "M".repeat(24) },
      results: [],
    },
  ]) {
    await p.evaluate(
      (data) => (window as any).tv("spotlight", data, false),
      patch,
    );
    const m = await p.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ]);
    assert.ok(
      m[0] <= 320 && m[1] <= 569,
      "Phone reveal should fit, got " + m.join("x"),
    );
  }
});

// A browser plays nothing before a real click. Here a test's own scripts count
// as one, so hold the sound back until the page is clicked.
const waitForClick = () => {
  let clicked = false;
  addEventListener("pointerdown", () => (clicked = true), { capture: true });
  const Real = AudioContext;
  window.AudioContext = class extends Real {
    woken = false;
    get state() {
      return this.woken ? super.state : "suspended";
    }
    async resume() {
      if (!clicked) return;
      await super.resume();
      this.woken = true;
      this.dispatchEvent(new Event("statechange"));
    }
  };
};

// What the page plays from now on, on a clock that the test moves. Observes the
// real Web Audio graph of Chrome, not what a microphone would hear.
async function musicPage(t: TestContext) {
  const page = await setup(t);
  await page.setViewportSize({ width: 1280, height: 720 });
  // Keep wall time between Playwright commands from adding a final drum note
  // after the capture is read and before the spotlight begins.
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await page.evaluate(() => {
    const state = window as any;
    state.notes = [];
    const original = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when?: number) {
      state.notes.push(this.frequency.value);
      return original.call(this, when);
    };
  });
  await page.evaluate(waitForClick);
  await page.evaluate("window.tv('lobby',{music:true})");
  const notes = async () => page.evaluate<number[]>("window.notes.splice(0)");
  const press = (name: string) => page.getByRole("button", { name }).click();
  return { page, notes, press };
}

test("optional host music starts in the lobby with the first click and respects mute", async (t) => {
  const { page, notes, press } = await musicPage(t);
  // As after a reload, the browser plays nothing before a click on the page.
  await page.clock.runFor(2000);
  assert.deepEqual(await notes(), []);
  await page.getByRole("heading", { name: "Capital cities" }).click();
  await page.waitForFunction("window.notes.length");
  assert.equal((await notes())[0], 262);
  await press("Mute music");
  await notes();
  await page.clock.runFor(2000);
  assert.deepEqual(await notes(), []);
  await press("Enable music");
  await page.clock.runFor(2000);
  assert.ok((await notes()).length >= 2);
  // Others arrive all the time. The tune goes on instead of starting over.
  await page.evaluate("window.fire('progress',{ranks:[]})");
  await page.evaluate("window.tv('lobby',{music:true})");
  assert.deepEqual(await notes(), []);
});

test("optional host music changes with the reveal, respects mute and stops after the results", async (t) => {
  const { page, notes, press } = await musicPage(t);
  const stage = (phase: string) =>
    page.evaluate(
      ({ phase, question }) =>
        (window as any).tv(phase, { music: true, question, results: [] }),
      { phase, question: picture },
    );
  await press("Start quiz");
  await page.waitForFunction("window.notes.length");
  await notes();
  await stage("question");
  assert.equal((await notes())[0], 262);
  await press("Mute music");
  await notes();
  await page.clock.runFor(1200);
  assert.deepEqual(await notes(), []);
  await press("Enable music");
  await stage("locked");
  await notes();
  await page.clock.runFor(650);
  const drum = await notes();
  assert.ok(drum.length >= 4 && drum[0] < drum.at(-1)!);
  await stage("spotlight");
  assert.equal((await notes())[0], 392);
  await stage("results");
  await page.clock.runFor(1200);
  assert.deepEqual(await notes(), []);
  await stage("finished");
  await page.clock.runFor(1500);
  assert.deepEqual((await notes()).slice(-3), [784, 988, 1175]);
});

function teamStandings(...otherNames: string[]) {
  const names = ["Team VikingA", "Team VikingB", ...otherNames];
  return Array.from({ length: 20 }, (_, i) => ({
    name: names[i] ?? "Member " + i,
    score: 50000 - i,
    movement: i ? 2 : -1,
  }));
}

test("the lobby plays the tune of the quiz, and phones stay silent", async (t) => {
  const page = await setup(t);
  await page.evaluate(() => {
    const state = window as any;
    state.notes = [];
    state.contexts = 0;
    const original = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when?: number) {
      state.notes.push(this.frequency.value);
      return original.call(this, when);
    };
    state.tv("lobby", { music: true, me: { name: "Flo", score: 0 } }, false);
  });
  await page.getByRole("heading").first().click();
  assert.equal(await page.evaluate("window.notes.length"), 0);
  await page.evaluate("window.tv('lobby',{music:true,tune:'moon'})");
  await page.getByRole("heading", { name: "Capital cities" }).click();
  await page.waitForFunction("window.notes[0]===220");
});

test("similar TV names stay distinct beside rank movements without changing full names", async (t) => {
  const p = await setup(t);
  const ranks = teamStandings("Player 1", "Team ABC", "Name AB", "Team 1");
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.evaluate(
    (ranks) =>
      (window as any).tv("results", {
        question: {
          type: "text",
          prompt: "Spelling",
          seconds: 20,
          correct: "OK",
          options: [],
        },
        ranks,
        results: [],
      }),
    ranks,
  );
  const labels = p.locator(".live-board li span[title]");
  assert.deepEqual(
    await labels.allInnerTexts(),
    ranks.map((r) => r.name),
  );
  assert.ok(
    await labels
      .nth(2)
      .evaluate((label) =>
        [label, ...label.children].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
    "a short name that fits stays fully visible",
  );
  const sizes = await p
    .locator(".live-board li span[title^='Team Viking']")
    .evaluateAll((labels) =>
      labels.map((label) => {
        const range = new Range();
        const text = label.lastChild!;
        range.setStart(text, text.textContent!.length - 1);
        range.setEndAfter(text);
        return {
          width: label.clientWidth,
          text: label.scrollWidth,
          ending:
            range.getBoundingClientRect().right -
            label.getBoundingClientRect().left,
        };
      }),
    );
  assert.equal(sizes.length, 2);
  assert.ok(
    sizes.every(({ width, ending }) => ending <= width + 1),
    JSON.stringify(sizes),
  );
});

const q = {
  type: "text",
  correct: "W".repeat(180),
  options: [],
  prompt: "Spelling",
  seconds: 20,
};
const ranks = teamStandings();
test("long typed answers fit both the phone and TV spotlight", async (t) => {
  const p = await setup(t);
  const heights = [];
  for (const [width, height] of [
    [360, 720],
    [1920, 1080],
  ]) {
    await p.setViewportSize({ width, height });
    await p.emulateMedia({ reducedMotion: "reduce" });
    await p.evaluate(
      ({ q, ranks, phone }) =>
        (window as any).tv(
          "spotlight",
          {
            question: q,
            ranks,
            me: phone ? ranks[0] : undefined,
            results: [
              {
                answer: "Other",
                points: 0,
                name: ranks[0].name,
                elapsedMs: 1000,
              },
            ],
          },
          !phone,
        ),
      { q, ranks, phone: width === 360 },
    );
    heights.push(await p.evaluate(() => document.body.scrollHeight));
  }
  assert.deepEqual(heights, [720, 1080]);
});
test("long ordered choices remain identifiable when reordered", async (t) => {
  const p = await setup(t);
  const order = {
    ...q,
    type: "order",
    options: [
      { text: "East side of a very large and distinctive mountain" },
      { text: "West side of a very large and distinctive mountain" },
    ],
    correct: [1, 0],
  };
  await p.evaluate(
    ({ order, ranks }) =>
      (window as any).tv(
        "results",
        {
          question: order,
          ranks,
          me: ranks[0],
          results: [
            { name: ranks[0].name, answer: [0, 1], points: 0, elapsedMs: 2400 },
          ],
        },
        false,
      ),
    { order, ranks },
  );
  const choice = await p.locator(".your-choice").innerText();
  const legend = await p.locator(".live-results .live-bar").allInnerTexts();
  assert.ok(
    choice.includes("East") ||
      legend.some((l) => l.includes("A") && l.includes("East")),
    JSON.stringify({ choice, legend }),
  );
});

test("the full speed award is screen-reader text and ties and empty open votes have their own reveals", async (t) => {
  const p = await setup(t);
  await p.emulateMedia({ reducedMotion: "reduce" });
  const same = {
    ...revealRound,
    me: revealRanks[0],
    results: revealRound.results.map((v) => ({ ...v, elapsedMs: 1200 })),
  };
  await p.evaluate(
    (data) => (window as any).tv("spotlight", data, false),
    same,
  );
  assert.match(await p.locator(".show-kicker").innerText(), /Joint fastest/);
  assert.equal(
    await p.locator(".stage-points .visually-hidden").textContent(),
    "+970 points",
  );
  const poll = {
    ...same,
    question: { ...picture, type: "poll", correct: [] },
    results: [
      { answer: [0], points: 0 },
      { answer: [1], points: 0 },
    ],
  };
  await p.evaluate(
    (data) => (window as any).tv("spotlight", data, false),
    poll,
  );
  assert.match(await p.locator(".stage-copy").innerText(), /It’s a tie/);
  await p.evaluate((data) => (window as any).tv("spotlight", data, false), {
    ...poll,
    results: [],
  });
  assert.match(await p.locator(".stage-copy").innerText(), /No votes/);
});

test("standings travel between columns and pages, honour tied rows and reduced motion", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  const ranks = guestList(21);
  ranks[1].score = ranks[0].score;
  const previousOrder = ranks.map((r) => r.name);
  [previousOrder[0], previousOrder[10]] = [previousOrder[10], previousOrder[0]];
  [previousOrder[5], previousOrder[20]] = [previousOrder[20], previousOrder[5]];
  const present = () =>
    p.evaluate((data) => (window as any).tv("results", data), {
      ranks,
      previousOrder,
      results: [],
    });
  await present();
  const rows = p.locator(".live-board li");
  const motion = async (index: number) =>
    rows.nth(index).evaluate((el) => {
      const a = el.getAnimations()[0];
      if (!a) return null;
      const start = (a.effect as KeyframeEffect).getKeyframes()[0];
      const m = new DOMMatrix(String(start.transform));
      return { x: m.m41, y: m.m42 };
    });
  assert.ok((await motion(0))!.x > 0);
  assert.ok((await motion(10))!.x < 0);
  assert.equal(await motion(1), null);
  assert.ok((await motion(5))!.y > 0);
  await p.getByLabel("Next standings").click();
  assert.ok((await motion(0))!.y < 0);
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.getByLabel("Previous standings").click();
  assert.equal(await motion(0), null);
  assert.equal(await rows.first().getAttribute("value"), "1");
  assert.equal(await rows.nth(1).getAttribute("value"), "1");
});

test("wrapped phone names start in separate slots before swapping", async (t) => {
  const p = await setup(t);
  for (const width of [320, 360]) {
    await p.setViewportSize({ width, height: 568 });
    const ranks = [
      { name: "Mia", score: 1020, movement: 1 },
      { name: "W".repeat(24), score: 950, movement: -1 },
    ];
    await p.evaluate((data) => (window as any).tv("results", data, false), {
      ranks,
      me: ranks[0],
      previousOrder: ranks.map((r) => r.name).reverse(),
      results: [],
    });
    const bounds = await p.locator(".live-board li").evaluateAll((rows) =>
      rows.map((row) => {
        const motion = row.getAnimations()[0];
        motion.pause();
        motion.currentTime = 0;
        const { top, bottom } = row.getBoundingClientRect();
        return { top, bottom };
      }),
    );
    assert.ok(bounds[0].top >= bounds[1].bottom - 0.1, JSON.stringify(bounds));
  }
});

test("row highlights follow shared rank even when physical movement differs", async (t) => {
  const p = await setup(t);
  const ranks = [
    { name: "B", score: 300, movement: 0 },
    { name: "C", score: 200, movement: -1 },
    { name: "A", score: 100, movement: -2 },
  ];
  await p.evaluate((data) => (window as any).tv("results", data), {
    ranks,
    previousOrder: ["A", "B", "C"],
    results: [],
  });
  const colors = await p.locator(".live-board li").evaluateAll((rows) =>
    rows.map((row) => {
      const motion = row.getAnimations()[0];
      const effect = motion.effect as KeyframeEffect;
      effect.updateTiming({ easing: "linear", delay: 0, duration: 1000 });
      motion.pause();
      motion.currentTime = 570;
      return getComputedStyle(row).backgroundColor;
    }),
  );
  assert.equal(colors[0], "rgba(0, 0, 0, 0)");
  assert.equal(colors[1], colors[2]);
  assert.notEqual(colors[1], colors[0]);
});

test("lettered answer rows fit a bright themed TV and a narrow phone without colour cues", async (t) => {
  const p = await setup(t);
  for (const width of [320, 1280]) {
    const host = width > 500;
    await p.setViewportSize({ width, height: host ? 720 : 640 });
    await p.evaluate(
      (host) => (window as any).tv("question", { theme: "#ffffff" }, host),
      host,
    );
    const items = await p.locator(".vote-tile").evaluateAll((rows) =>
      rows.map((r) => ({
        top: r.getBoundingClientRect().top,
        height: r.getBoundingClientRect().height,
        label: r.querySelector("b")?.textContent,
        color: getComputedStyle(r).backgroundColor,
      })),
    );
    assert.deepEqual(
      items.map((i) => i.label),
      ["A", "B", "C", "D"],
    );
    assert.equal(new Set(items.map((i) => i.color)).size, 1);
    assert.ok(
      items.every(
        (r, i) =>
          r.height >= 44 &&
          (!i || r.top >= items[i - 1].top + items[i - 1].height),
      ),
    );
    assert.ok(
      await p.evaluate(
        () =>
          document.body.scrollHeight <= innerHeight + 1 &&
          document.body.scrollWidth <= innerWidth,
      ),
    );
  }
  await p.setViewportSize({ width: 320, height: 600 });
  await p.evaluate(() => (window as any).show("multi"));
  await p.keyboard.press("Tab");
  await p.keyboard.press("Space");
  const selected = p.locator(".vote-tile[aria-pressed=true]");
  assert.equal(await selected.count(), 1);
  assert.ok(
    await selected.evaluate(
      (el) =>
        el.matches(":focus-visible") &&
        getComputedStyle(el).outlineStyle !== "none",
    ),
  );
});

test("TV answers stay clear of sticky controls, including 800px presentations and long prompts", async (t) => {
  const p = await setup(t);
  const { starters } = await import("../src/starter.ts");
  for (const width of [800, 1280, 1920]) {
    await p.setViewportSize({ width, height: (width * 9) / 16 });
    const hidden = await p.evaluate(
      (questions) => {
        return questions
          .filter((question) => {
            (window as any).tv("question", { question, music: true });
            const last = document.querySelector(".vote-tile:last-child")!;
            return (
              last.getBoundingClientRect().bottom >
                document.querySelector("footer")!.getBoundingClientRect().top +
                  1 ||
              document.querySelector("footer")!.getBoundingClientRect().bottom >
                innerHeight + 1
            );
          })
          .map((q) => q.prompt);
      },
      [
        ...starters.flatMap((s) => s.questions),
        ...[162, 200, 300].map((n) => ({
          ...starters[0].questions[0],
          prompt:
            "Look closely at the following clues and decide which city fits best. "
              .repeat(5)
              .slice(0, n),
        })),
      ],
    );
    assert.deepEqual(
      hidden,
      [],
      String(width) + "px: " + hidden.length + " prompts obscure answers",
    );
  }
});
test("landscape phone can reach the last answer without scrolling", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 844, height: 390 });
  await p.evaluate(() =>
    (window as any).tv(
      "question",
      { me: { name: "River", score: 500 } },
      false,
    ),
  );
  assert.ok(
    await p
      .locator(".vote-tile")
      .last()
      .evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
  );
});
test("owl looks in one direction during suspense", async (t) => {
  const p = await setup(t);
  await p.evaluate((data) => (window as any).tv("locked", data), revealRound);
  const dx = await p.locator(".owl-wrap").evaluate((el) => {
    const motions = el.getAnimations({ subtree: true });
    for (const a of motions) {
      a.pause();
      a.currentTime = 0;
    }
    const eyes = Array.from(el.querySelectorAll(".owl-eye"));
    const x = eyes.map((e) => e.getBoundingClientRect().left);
    for (const a of motions)
      if ((a as CSSAnimation).animationName === "look-around")
        a.currentTime = 350;
    return eyes.map((e, i) => e.getBoundingClientRect().left - x[i]);
  });
  assert.ok(dx[0] * dx[1] > 0);
});

const popularRound = {
  question: { ...picture, type: "popular", seconds: 20, correct: [1] },
  ranks: revealRanks,
  participants: 4,
  count: 3,
  results: [
    { name: "Ari", points: 1000, answer: [1] },
    { name: "Bo", points: 0, answer: [0] },
    { name: "Cleo", points: 1000, answer: [1] },
  ],
};
const graded = /correct|wrong|not quite|fastest|in a row|streak/i;

test("a popular vote says that the most votes win, before and after voting", async (t) => {
  const p = await setup(t);
  const question = { ...popularRound.question, correct: [] };
  for (const host of [true, false]) {
    await p.setViewportSize(
      host ? { width: 1280, height: 720 } : { width: 320, height: 568 },
    );
    const me = host ? undefined : revealRanks[0];
    await p.evaluate(
      ({ data, host }) => (window as any).tv("question", data, host),
      { data: { question, me }, host },
    );
    const main = p.locator("main");
    assert.match(await main.innerText(), /Popular vote/i);
    assert.match(await main.innerText(), /Most votes wins 1,000 points/i);
    assert.equal(await p.locator(".vote-tile").count(), 4);
    assert.doesNotMatch(await main.innerText(), graded);
    const { scrollWidth, scrollHeight } = await p.evaluate(() => {
      const { scrollWidth, scrollHeight } = document.body;
      return { scrollWidth, scrollHeight };
    });
    assert.ok(scrollWidth <= (host ? 1280 : 320));
    if (host) assert.ok(scrollHeight <= 720);
  }
  await p.evaluate((data) => (window as any).tv("question", data, false), {
    question,
    me: revealRanks[0],
    voted: true,
  });
  const text = await p.locator("main").innerText();
  assert.match(text, /Vote received/);
  assert.match(text, /Most votes wins 1,000 points/i);
  assert.doesNotMatch(text, graded);
  assert.doesNotMatch(text, /Rome|Paris/);
});

test("the longest question fits an HD TV in every type with choices", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  for (const type of ["single", "multi", "order", "poll", "popular"]) {
    await p.evaluate((data) => (window as any).tv("question", data), {
      question: {
        type,
        prompt: "Which of these ".repeat(20).trim(),
        options: ["Rome", "Paris", "Oslo", "Tokyo"].map((city) => ({
          text: city + " in the middle of summer",
        })),
        correct: [],
      },
    });
    assert.equal(await p.locator(".vote-tile").count(), 4);
    assert.ok(
      await p.evaluate(() => document.body.scrollHeight <= 720),
      type + " makes the TV scroll",
    );
  }
});

const decoded = (p: Page) =>
  p.evaluate(() =>
    Promise.all(Array.from(document.images, (i) => i.decode())).then(() => {}),
  );
const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Sunday"];
const sixDays = (type: string, photos = true) => ({
  type,
  prompt: "Which day suits you?",
  options: days.map((text) => ({ text, ...(photos && { image }) })),
  correct: ["single", "picture"].includes(type) ? [5] : [],
});

test("six answers with photos fit a small phone and a landscape one", async (t) => {
  const p = await setup(t);
  for (const [width, height] of [
    [360, 640],
    [844, 390],
  ])
    for (const type of ["poll", "multi"]) {
      await p.setViewportSize({ width, height });
      await p.evaluate(
        (question) =>
          (window as any).tv(
            "question",
            { question, me: { name: "Flo", score: 0 } },
            false,
          ),
        sixDays(type),
      );
      await decoded(p);
      assert.equal(await p.locator(".vote-tile img").count(), 6);
      const places = await p
        .locator(".vote-tile")
        .evaluateAll((tiles) =>
          tiles.map((tile) => tile.getBoundingClientRect().toJSON()),
        );
      const where = `${type} on ${width} × ${height}`;
      for (const { left, right, bottom, height: tall } of places) {
        assert.ok(left >= 0 && right <= width, where);
        assert.ok(bottom <= height, where + ` ends at ${bottom}`);
        assert.ok(tall >= 44, where + " needs room for a finger");
      }
      assert.deepEqual(await p.locator(".vote-tile b").allInnerTexts(), [
        ..."ABCDEF",
      ]);
      assert.equal(await p.evaluate(() => document.body.scrollWidth), width);
    }
  const submit = p.getByRole("button", { name: "Submit" });
  await p.setViewportSize({ width: 360, height: 640 });
  const box = (await submit.boundingBox())!;
  assert.ok(
    box.y + box.height <= 640,
    "Submit ends at " + (box.y + box.height),
  );
});

test("six answers fit the shared screen, before and after the vote", async (t) => {
  const p = await setup(t);
  const votes = Array.from({ length: 8 }, (_, i) => ({
    name: "P" + i,
    points: 0,
    answer: [i % 6],
  }));
  const long = "in the middle of a long and very rainy summer ".repeat(3);
  const plain = sixDays("poll", false);
  const questions = {
    photos: sixDays("poll"),
    "a photo on top": { ...sixDays("picture"), image },
    "a rule": { ...sixDays("popular"), image },
    words: plain,
    "long words": {
      ...plain,
      prompt: "Which of these ".repeat(20).trim(),
      options: days.map((day) => ({ text: (day + " " + long).slice(0, 120) })),
    },
  };
  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
  ])
    for (const [name, question] of Object.entries(questions))
      for (const phase of ["question", "results"]) {
        await p.setViewportSize({ width, height });
        await p.evaluate(([phase, patch]) => (window as any).tv(phase, patch), [
          phase,
          { question, results: votes, count: 8 },
        ] as const);
        await decoded(p);
        const where = `${name}, ${phase} on ${width} × ${height}`;
        const tall = await p.evaluate(() => document.body.scrollHeight);
        assert.ok(tall <= height, `${where} takes ${tall}`);
        const last = p.locator(".vote-tile, .live-bar").last();
        const footer = (await p.locator("footer").boundingBox())!;
        const box = (await last.boundingBox())!;
        assert.ok(box.y + box.height <= footer.y + 1, where + " is covered");
      }
});

test("a popular vote with a photo keeps the host controls in view on a low laptop window", async (t) => {
  const p = await setup(t);
  const question = {
    type: "popular",
    prompt: "Which city would you visit first?",
    image,
    options: ["Rome", "Paris", "Oslo", "Tokyo"].map((text) => ({ text })),
    correct: [],
  };
  for (const height of [650, 700, 720]) {
    await p.setViewportSize({ width: 1366, height });
    await p.evaluate((data) => (window as any).tv("question", data), {
      question,
    });
    await p.evaluate(() =>
      Promise.all(Array.from(document.images, (i) => i.decode())),
    );
    const button = p.getByRole("button", { name: "Reveal answers" });
    const box = (await button.boundingBox())!;
    assert.ok(box.y + box.height <= height, "button below " + height);
    assert.ok(
      await p.evaluate(() => document.body.scrollHeight <= innerHeight),
    );
  }
});

test("the reveal of a popular vote names the winner and never grades an opinion", async (t) => {
  const p = await setup(t);
  await p.emulateMedia({ reducedMotion: "reduce" });
  const show = async (phase: string, patch: object, host = false) => {
    await p.evaluate(
      ({ phase, data, host }) => (window as any).tv(phase, data, host),
      { phase, data: { ...popularRound, ...patch }, host },
    );
    const text = await p.locator("main").innerText();
    assert.doesNotMatch(text, graded);
    return text;
  };
  const [ari, bo, , dee] = revealRanks;
  assert.match(await show("locked", { me: ari }), /Voting closed/);
  const won = await show("spotlight", { me: ari });
  assert.match(won, /Most votes!/);
  assert.match(won, /\+1,000 points/);
  assert.match(won, /Up 2 places/);
  const outvoted = await show("spotlight", { me: bo });
  assert.match(outvoted, /Outvoted!/);
  assert.match(outvoted, /Paris/);
  assert.match(await show("spotlight", { me: dee }), /No vote/);
  await p.setViewportSize({ width: 1280, height: 720 });
  const tv = await show("spotlight", {}, true);
  assert.match(tv, /Most votes · 1,000 points/i);
  assert.match(tv, /Paris/);
  assert.match(tv, /2 of 3 votes/);
  const tie = await show(
    "spotlight",
    { question: { ...popularRound.question, correct: [0, 1] } },
    true,
  );
  assert.match(tie, /tie/i);
  assert.match(tie, /Rome \+ Paris/);
});

test("the results of a popular vote mark the winner and show personal points", async (t) => {
  const p = await setup(t);
  const show = async (me: Rank | undefined, host = false) => {
    await p.evaluate(
      ({ data, host }) => (window as any).tv("results", data, host),
      { data: { ...popularRound, me }, host },
    );
    return p.locator(".live-summary").innerText();
  };
  const [ari, bo, , dee] = revealRanks;
  assert.match(await show(ari), /Most votes · \+1000 points/);
  assert.match(await show(ari), /Your pick · Paris/);
  assert.match(await show(bo), /Outvoted · 0 points/);
  assert.match(await show(dee), /Skipped · 0 points/);
  assert.match(await show(ari), /3 responses · 1 skipped/);
  assert.doesNotMatch(await show(ari), graded);
  await p.setViewportSize({ width: 1280, height: 720 });
  await show(undefined, true);
  const winner = p.locator(".live-bar.right");
  assert.equal(await winner.count(), 1);
  assert.match(await winner.innerText(), /Paris/);
  assert.equal(await winner.getByLabel("Most votes").count(), 1);
  assert.equal(await p.getByLabel("Correct").count(), 0);
});

test("an empty popular vote reveals nothing to celebrate", async (t) => {
  const p = await setup(t);
  const empty = {
    ...popularRound,
    question: { ...popularRound.question, correct: [] },
    results: [],
    count: 0,
  };
  for (const host of [true, false]) {
    await p.evaluate(
      ({ data, host }) => (window as any).tv("spotlight", data, host),
      { data: { ...empty, me: host ? undefined : revealRanks[0] }, host },
    );
    assert.match(await p.locator("main").innerText(), /No vote/);
    assert.equal(await p.locator(".mood-happy,.owl-sparks").count(), 0);
    assert.equal(await p.locator(".right-answer").count(), 0);
  }
});

const shape = (width: number, height: number) =>
  `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${height}'%3E%3Crect width='100%25' height='100%25' fill='%23ff9955'/%3E%3C/svg%3E`;
const memeRound = (meme: object = {}) => ({
  ...revealRound,
  question: {
    ...revealRound.question,
    meme: { image, text: "Told you so", motion: "glide", ...meme },
  },
});
// Stops a meme at one point of its way, as a share of its playing time.
const freeze = (page: Page, share: number) =>
  page.locator(".meme").evaluate((el, share) => {
    const [animation] = el.getAnimations();
    const { delay, duration } = animation.effect!.getComputedTiming();
    animation.pause();
    animation.currentTime = Number(delay) + Number(duration) * share;
  }, share);

test("a meme plays on the shared screen after the results, leaves by itself and can be replayed", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.evaluate((data) => (window as any).tv("results", data), memeRound());
  const meme = p.locator(".meme[data-playing]");
  await meme.waitFor({ state: "attached" });
  assert.equal(await meme.locator("img").count(), 1);
  // The results come first.
  assert.equal(
    await meme.evaluate((el) => getComputedStyle(el).animationDelay),
    "1.5s",
  );
  await freeze(p, 0.5);
  assert.match(await meme.innerText(), /Told you so/);
  const finish = () =>
    p.locator(".meme").evaluate((el) => el.getAnimations()[0].finish());
  await finish();
  await p.waitForFunction(() => !document.querySelector(".meme"));
  await p.getByRole("button", { name: "Replay meme" }).click();
  await p.locator(".meme[data-playing]").waitFor({ state: "attached" });
  await finish();
  await p.waitForFunction(() => !document.querySelector(".meme"));
});

test("a meme stays off phones and off every screen before the results", async (t) => {
  const p = await setup(t);
  for (const [phase, host] of [
    ["question", true],
    ["locked", true],
    ["spotlight", true],
    ["results", false],
    ["spotlight", false],
  ] as const) {
    await p.evaluate(
      ({ phase, data, host }) => (window as any).tv(phase, data, host),
      {
        phase,
        data: { ...memeRound(), me: host ? undefined : revealRanks[0] },
        host,
      },
    );
    assert.equal(await p.locator(".meme").count(), 0, phase);
    assert.doesNotMatch(await p.locator("body").innerText(), /Told you so/);
    assert.equal(
      await p.getByRole("button", { name: "Replay meme" }).count(),
      0,
    );
  }
  await p.evaluate((data) => (window as any).tv("results", data), revealRound);
  assert.equal(await p.getByRole("button", { name: "Replay meme" }).count(), 0);
});

test("a meme fits every shape of photo and quote and never covers the host controls", async (t) => {
  const p = await setup(t);
  const long = "I would like to thank my phone for this ".repeat(3).trim();
  assert.ok(long.length >= 118 && long.length <= 120);
  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
    [1366, 650],
  ])
    for (const motion of ["glide", "pop", "bounce"])
      for (const [photo, text] of [
        [shape(1200, 300), "Told you so"],
        [shape(300, 1200), long],
        [shape(800, 800), ""],
      ]) {
        const example = `${motion} at ${width}, "${text.slice(0, 9)}"`;
        await p.setViewportSize({ width, height });
        await p.evaluate(() => (window as any).tv("lobby"));
        await p.evaluate(
          (data) => (window as any).tv("results", data),
          memeRound({ image: photo, text, motion }),
        );
        await p.locator(".meme[data-playing]").waitFor({ state: "attached" });
        await freeze(p, 0.5);
        const next = p.getByRole("button", { name: "Next question" });
        const top = (await next.boundingBox())!.y;
        const parts = p.locator(".meme img, .meme figcaption");
        assert.equal(await parts.count(), text ? 2 : 1, example);
        for (const part of await parts.all()) {
          const box = (await part.boundingBox())!;
          assert.ok(box.x >= 0 && box.x + box.width <= width, example);
          assert.ok(box.y >= 0 && box.y + box.height <= top, example);
          assert.ok(box.width >= 60 && box.height >= 20, example);
        }
        for (const share of [0, 0.1, 0.3, 0.7, 0.99]) {
          await freeze(p, share);
          const [w, h] = await p.evaluate(() => [
            document.documentElement.scrollWidth,
            document.documentElement.scrollHeight,
          ]);
          assert.ok(w <= width && h <= height, example + " scrolls");
          await next.click({ trial: true });
        }
      }
});

test("a meme adds no sideways scrolling where scrollbars take up space", async (t) => {
  // Playwright hides scrollbars. Windows and many Linux desktops show them.
  const desktop = await chromium.launch({
    channel: "chrome",
    ignoreDefaultArgs: ["--hide-scrollbars"],
  });
  t.after(() => desktop.close());
  const p = await setup(t, desktop);
  await p.setViewportSize({ width: 1000, height: 420 });
  await p.evaluate((data) => (window as any).tv("results", data), memeRound());
  await p.locator(".meme[data-playing]").waitFor({ state: "attached" });
  const { bar, sideways } = await p.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return {
      bar: innerWidth - clientWidth,
      sideways: scrollWidth - clientWidth,
    };
  });
  assert.ok(bar > 0, "the page needs a vertical scrollbar for this test");
  assert.equal(sideways, 0);
});

test("a meme stands still for people who want less motion", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.evaluate(
    (data) => (window as any).tv("results", data),
    memeRound({ motion: "bounce" }),
  );
  await p.locator(".meme[data-playing]").waitFor({ state: "attached" });
  const places = [];
  for (const share of [0, 0.25, 0.5, 0.99]) {
    await freeze(p, share);
    places.push(await p.locator(".meme img").boundingBox());
  }
  for (const place of places) assert.deepEqual(place, places[0]);
  assert.ok(await p.locator(".meme figcaption").isVisible());
  await p.locator(".meme").evaluate((el) => el.getAnimations()[0].finish());
  await p.waitForFunction(() => !document.querySelector(".meme"));
});

test("a meme whose photo cannot load leaves the results alone", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.evaluate(
    (data) => (window as any).tv("results", data),
    memeRound({ image: "data:image/png;base64,broken" }),
  );
  await p.waitForFunction(() => !document.querySelector(".meme"));
  assert.doesNotMatch(await p.locator("body").innerText(), /Told you so/);
  assert.match(await p.locator("body").innerText(), /Leaderboard/);
});

test("closest wins tells its rule, keeps the verdict back and names the winner", async (t) => {
  const p = await setup(t);
  await p.emulateMedia({ reducedMotion: "reduce" });
  const question = {
    type: "number",
    prompt: "How many steps are there in the Eiffel Tower?",
    options: [],
    correct: "1665",
    closest: true,
    seconds: 20,
  };
  const results = [
    { name: "Ari", answer: "1700", points: 1000 },
    { name: "Bo", answer: "1", points: 0 },
  ];
  const [ari, bo] = [
    { name: "Ari", score: 1000 },
    { name: "Bo", score: 0 },
  ];
  const show = async (phase: string, patch: object = {}) => {
    const host = !("me" in patch);
    await p.setViewportSize(
      host ? { width: 1280, height: 720 } : { width: 320, height: 568 },
    );
    const data = { question, results, participants: 3, ranks: [ari, bo] };
    await p.evaluate(
      ([phase, data, host]) => (window as any).tv(phase, data, host),
      [phase, { ...data, ...patch }, host] as const,
    );
    assert.ok(
      await p.evaluate(() => document.body.scrollWidth <= innerWidth),
      phase,
    );
    return p.locator("main").innerText();
  };
  const hidden = { question: { ...question, correct: [] }, results: undefined };
  const rule = /Closest wins · The nearest guess wins 1,000 points/;
  assert.match(await show("question", hidden), rule);
  assert.match(await show("question", { ...hidden, me: ari }), rule);
  await p.getByLabel("Your answer").fill("1e999999");
  assert.ok(await p.getByRole("button", { name: "Submit" }).isDisabled());
  const voted = await show("question", { ...hidden, me: ari, voted: true });
  assert.match(voted, /Guess received/);
  assert.doesNotMatch(voted, graded);
  assert.match(await show("locked", hidden), /Guesses locked!/);
  const tv = await show("spotlight");
  assert.match(tv, /Correct answer\s+1665\s+Ari was closest · 35 off/i);
  assert.match(await show("spotlight", { me: ari }), /35 off\s+Closest!/i);
  const lost = await show("spotlight", { me: bo });
  assert.match(lost, /1664 off\s+Not closest\s+1665/i);
  assert.match(await show("spotlight", { results: [] }), /No guesses/);
  assert.match(await show("results"), /Answer · 1665/);
  const mine = await show("results", { me: ari });
  assert.match(mine, /Closest · \+1000 points/);
  assert.match(mine, /Your pick · 1700/);
  assert.match(await show("results", { me: bo }), /Not closest · 0 points/);
});

test("the golden announcement fits both screens, holds no controls and respects reduced motion", async (t) => {
  const p = await setup(t);
  for (const [width, height] of [
    [1280, 720],
    [320, 568],
    [640, 360],
  ]) {
    const host = width === 1280;
    await p.setViewportSize({ width, height });
    await p.emulateMedia({ reducedMotion: host ? "reduce" : "no-preference" });
    const me = host ? undefined : { name: "Mimi", score: 100 };
    await p.evaluate(
      ({ me, host }) =>
        (window as any).tv("golden", { me, question: undefined }, host),
      { me, host },
    );
    const text = await p.locator("main").innerText();
    assert.match(text, /Golden question/i);
    assert.match(text, /Worth twice as much/);
    assert.match(text, /Question 1 of 2/);
    assert.equal(await p.locator("footer").count(), 0);
    const moving = await p
      .locator(".golden-stage")
      .evaluate((el) => el.getAnimations({ subtree: true }).length);
    assert.equal(moving > 0, !host);
    const { scrollWidth, scrollHeight } = await p.evaluate(() => {
      const { scrollWidth, scrollHeight } = document.body;
      return { scrollWidth, scrollHeight };
    });
    assert.ok(scrollWidth <= width && scrollHeight <= height + 1, text);
  }
});

test("a game that moves on by itself counts down, pauses and says why it stopped", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  const show = async (phase: string, patch: object, host = true) => {
    const now = Date.now();
    const data = { serverTime: now, deadline: now + 9_500, auto: 10, ...patch };
    await p.evaluate(
      ([phase, data, host]) => (window as any).tv(phase, data, host),
      [phase, data, host] as const,
    );
    return p.locator("main").innerText();
  };
  const upNext = (text: RegExp) => p.locator(".up-next", { hasText: text });
  const results = { results: [], participants: 8 };
  await show("results", results);
  await upNext(/Next question in \d+ s/).waitFor();
  await show("results", { ...results, index: 1 });
  await upNext(/Podium in \d+ s/).waitFor();
  await p.getByRole("button", { name: "Pause", exact: true }).click();
  const last = () => p.evaluate("window.calls.at(-1)");
  const screen = { pin: "123456", index: 1, phase: "results" };
  assert.deepEqual(await last(), {
    event: "pause",
    params: { ...screen, paused: true },
  });
  const held = { ...results, index: 1, paused: true, deadline: 0 };
  const problem = "Could not save report. Check disk space and retry.";
  const text = await show("results", { ...held, problem });
  assert.match(text, /Paused/);
  assert.doesNotMatch(text, /in \d+ s/);
  assert.equal(await p.getByRole("alert").innerText(), problem);
  await p.getByRole("button", { name: "Continue", exact: true }).click();
  assert.deepEqual(await last(), {
    event: "pause",
    params: { ...screen, paused: false },
  });
  await show("loading", { question: undefined, waiting: 1 });
  await upNext(/Starts anyway in \d+ s/).waitFor();
  // No screen to show it, so nothing counts down until one is back.
  assert.doesNotMatch(
    await show("results", { ...results, deadline: 0 }),
    /in \d+ s/,
  );
  const phone = await show(
    "results",
    { ...results, me: { name: "Mimi", score: 100 } },
    false,
  );
  assert.doesNotMatch(phone, /Pause|in \d+ s/);
  assert.doesNotMatch(
    await show("results", { ...results, auto: undefined }),
    /Pause/,
  );
});

test("without a time limit nobody is told that time is up", async (t) => {
  const p = await setup(t);
  for (const host of [true, false]) {
    // A game with a clock came first, and its time ran out.
    await p.evaluate(
      (host) =>
        (window as any).tv("question", { deadline: Date.now() - 1 }, host),
      host,
    );
    await p.getByText("Time’s up").waitFor();
    await p.evaluate(
      (host) =>
        (window as any).tv("question", { untimed: true, deadline: 0 }, host),
      host,
    );
    await p.locator(".vote-tile").first().waitFor();
    assert.equal(await p.getByText("Time’s up").count(), 0);
    assert.equal(await p.locator(".live-clock").count(), 0);
    assert.match(await p.locator(".live-progress").innerText(), /answered/);
  }
});

test("a host chooses in the lobby how long the results stay up", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.evaluate("window.tv('lobby')");
  await p
    .getByLabel("Next question")
    .selectOption("By itself after 15 seconds");
  assert.deepEqual(await p.evaluate("window.calls.at(-1)"), {
    event: "pace",
    params: { pin: "123456", index: 0, phase: "lobby", seconds: 15 },
  });
  await p.evaluate("window.tv('lobby',{},false)");
  assert.equal(await p.getByLabel("Next question").count(), 0);
});

async function simulateSpeech(page: Page) {
  await page.evaluate(() => {
    const w = window as any;
    const speech = new EventTarget();
    w.spoken = [];
    w.stops = 0;
    w.voices = [{ voiceURI: "remote", localService: false }];
    Object.defineProperty(window, "speechSynthesis", {
      value: Object.assign(speech, {
        getVoices: () => w.voices,
        speak: (line: SpeechSynthesisUtterance) => {
          w.line = line;
          w.spoken.push([line.text, line.voice?.voiceURI, line.lang]);
        },
        cancel: () => {
          w.stops++;
        },
      }),
    });
    w.SpeechSynthesisUtterance = class {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    };
    w.notes = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function () {
      start.call(this);
      w.notes++;
    };
    w.tv("lobby", { music: true });
  });
}

test("read aloud uses only installed host voices, pauses music, respects mute and stops on reveal", async (t) => {
  const page = await setup(t);
  await simulateSpeech(page);
  const choice = page.getByLabel("Read aloud");
  assert.equal(await choice.count(), 0);
  await page.evaluate(`voices.push({voiceURI:"en",lang:"en-US",name:"Anna",localService:true});
    speechSynthesis.dispatchEvent(new Event("voiceschanged"))`);
  await choice.selectOption("en");
  assert.equal(await choice.locator("option").count(), 2);
  assert.ok(
    await page.evaluate("document.documentElement.scrollWidth <= innerWidth"),
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "Start quiz" }).click();
  // The lobby had music of its own.
  await page.evaluate("notes=0;tv('question',{music:true})");
  assert.deepEqual(await page.evaluate("spoken"), [
    ["Which is the capital of France?", "en", "en-US"],
  ]);
  await page.evaluate(
    "tv('question',{music:true,count:1}); for(let i=0;i<4;i++)line.onend()",
  );
  assert.deepEqual(
    await page.evaluate("spoken.slice(1)"),
    ["London", "Paris", "Rome", "Edinburgh"].map((text) => [
      text,
      "en",
      "en-US",
    ]),
  );
  assert.equal(await page.evaluate("notes"), 0);
  await page.evaluate("line.onend()");
  await page.waitForFunction("notes>0");
  await page.evaluate(
    "tv('results',{music:true});tv('question',{music:true,index:1})",
  );
  await page.getByRole("button", { name: "Mute music" }).click();
  assert.equal(await page.evaluate("stops"), 1);
  await page.evaluate("line.onend();tv('question',{music:true,index:2})");
  assert.equal(await page.evaluate("spoken.length"), 6);
  await page.getByRole("button", { name: "Enable music" }).click();
  await page.evaluate("tv('results',{music:true,index:2})");
  assert.equal(await page.evaluate("stops"), 2);
  await page.evaluate("tv('question',{},false)");
  assert.equal(await choice.count(), 0);
  assert.equal(await page.evaluate("spoken.length"), 7);
});

test("read aloud reads a photo question and stops there, because it has no choices", async (t) => {
  const page = await setup(t);
  await simulateSpeech(page);
  await page.evaluate(`voices.push({voiceURI:"en",lang:"en-US",name:"Anna",localService:true});
    speechSynthesis.dispatchEvent(new Event("voiceschanged"))`);
  await page.getByLabel("Read aloud").selectOption("en");
  // The click lets the page play sound.
  await page.getByRole("button", { name: "Start quiz" }).click();
  await page.evaluate(`tv('question',{music:true,question:{type:"spot",
    prompt:"Where is Lisbon?",image:"${wide}",options:[],correct:[]}})`);
  await page.evaluate("line.onend()");
  await page.waitForFunction("spoken.length && notes>0");
  assert.deepEqual(await page.evaluate("spoken.map(([text])=>text)"), [
    "Where is Lisbon?",
  ]);
});

test("read aloud names both ends before the things between them", async (t) => {
  const page = await setup(t);
  await simulateSpeech(page);
  await page.evaluate(`voices.push({voiceURI:"en",lang:"en-US",name:"Anna",localService:true});
    speechSynthesis.dispatchEvent(new Event("voiceschanged"))`);
  await page.getByLabel("Read aloud").selectOption("en");
  await page.evaluate(`tv('question',{question:{type:"ends",prompt:"Where?",
    ends:["Beach","Mountains"],options:[{text:"Swimming"},{text:"Hiking"}],
    correct:[]}})`);
  await page.evaluate("for(let i=0;i<5;i++)line.onend()");
  assert.deepEqual(await page.evaluate("spoken.map(([text])=>text)"), [
    "Where?",
    "Beach",
    "Mountains",
    "Swimming",
    "Hiking",
  ]);
});

test("timed photos follow the room clock on a slow phone, including on reconnect", async (t) => {
  const tv = await setup(t);
  await tv.setViewportSize({ width: 1280, height: 720 });
  const phone = await setup(t);
  const session = await phone.context().newCDPSession(phone);
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const question = {
    type: "single",
    prompt: "Who?",
    seconds: 20,
    image: "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
    stepPhoto: true,
    options: [{ text: "A" }, { text: "B" }],
    correct: [0],
  };
  const show = async (page: Page, serverTime: number, patch: object = {}) =>
    page.evaluate(
      ({ host, state }) => (window as any).tv("question", state, host),
      {
        host: page === tv,
        state: { question, serverTime, deadline: 21000, ...patch },
      },
    );
  const blur = (page: Page, elapsed: number) =>
    page.locator(".live-prompt img").evaluate((img, elapsed) => {
      const [animation] = img.getAnimations();
      if (animation) {
        animation.pause();
        animation.currentTime = elapsed;
      }
      return getComputedStyle(img).filter;
    }, elapsed);
  await show(tv, 1000);
  assert.equal(await blur(tv, 0), "blur(12px)");
  assert.equal(await blur(tv, 10000), "blur(4px)");
  await show(phone, 11000);
  assert.equal(await blur(phone, 0), "blur(4px)");
  assert.equal(await blur(tv, 15000), "none");
  await phone.emulateMedia({ reducedMotion: "reduce" });
  await show(phone, 2000);
  assert.equal(await blur(phone, 0), "blur(12px)");
  await show(phone, 2000, { untimed: true, deadline: 0 });
  assert.equal(await blur(phone, 0), "none");
  await show(tv, 2000, { question: { ...question, stepPhoto: undefined } });
  assert.equal(await blur(tv, 0), "none");
  await show(tv, 2000, { phase: "spotlight", results: [] });
  assert.equal(
    await tv
      .locator(".reveal-stage img[alt=Question]")
      .evaluate((img) => getComputedStyle(img).filter),
    "none",
  );
});

const wish = {
  type: "open",
  prompt: "What would you bring to a desert island?",
  options: [],
  correct: [],
};
const longest = [
  "W".repeat(180),
  "🏝️".repeat(60),
  "Donaudampfschifffahrtsgesellschaft ".repeat(5).trim(),
  "魚".repeat(180),
  "A knife",
];
const crowd = (count: number, texts = longest) =>
  Array.from({ length: count }, (_, i) => ({
    name: "Wandering Raccoon No " + i,
    answer: texts[i % texts.length],
    points: 0,
  }));

// The notes that stick out of the screen, or whose words stick out of them.
const outside = (page: Page) =>
  page.evaluate(() => {
    const floor = document.querySelector("footer")!.getBoundingClientRect().top;
    const over = document.body.scrollHeight - innerHeight;
    const bad = [...document.querySelectorAll(".note")]
      .filter((el) => {
        const { right, bottom } = el.getBoundingClientRect();
        return (
          right > innerWidth ||
          bottom > floor ||
          [el, ...el.children].some(
            (e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth,
          )
        );
      })
      .map((el) => el.textContent!.slice(0, 20));
    return over > 0 ? [`${over} px too high`, ...bad] : bad;
  });

test("open answers fit the shared screen as notes, and the host turns the pages", async (t) => {
  const p = await setup(t);
  const next = p.getByRole("button", { name: "Next answers" });
  const long = "What would you bring? ".repeat(13);
  const rounds = [
    [1024, 768, true, long],
    [1024, 768, false, wish.prompt],
    [1280, 720, true, long],
    [1920, 1080, true, wish.prompt],
    [1920, 1080, false, long],
  ] as const;
  for (const [index, [width, height, named, prompt]] of rounds.entries()) {
    await p.setViewportSize({ width, height });
    const results = crowd(100).map(({ name, ...result }) =>
      named ? { ...result, name } : result,
    );
    const question = { ...wish, named, prompt };
    const patch = { index, question, results, participants: 100 };
    await p.evaluate((patch) => (window as any).tv("results", patch), patch);
    const seen: string[] = [];
    for (;;) {
      const where = `round ${index}, page after ${seen.length}`;
      assert.deepEqual(await outside(p), [], where);
      seen.push(...(await p.locator(".note-text").allTextContents()));
      if (await next.isDisabled()) break;
      await next.click();
    }
    // The texts are too long to print when they differ.
    const written = results.map(({ answer }) => answer);
    assert.ok(isDeepStrictEqual(seen, written), `${seen.length} notes`);
    const last = p.getByText("Wandering Raccoon No 99");
    assert.equal(await last.count(), named ? 1 : 0);
  }
  const board = p.getByRole("heading", { name: "Leaderboard" });
  assert.equal(await board.count(), 0);
});

test("one open answer needs no pages, and none says so", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  const patch = { question: { ...wish, named: true }, participants: 2 };
  await p.evaluate((patch) => (window as any).tv("results", patch), {
    ...patch,
    results: crowd(1, ["A knife"]),
  });
  assert.equal(await p.locator(".note").count(), 1);
  assert.equal(await p.getByRole("navigation", { name: "Answers" }).count(), 0);
  await p.evaluate((patch) => (window as any).tv("results", patch), {
    ...patch,
    results: [],
  });
  assert.equal(await p.locator(".note").count(), 0);
  await p.getByText("Nobody wrote anything this time.").waitFor();
});

test("a hidden note leaves the page, and the page stays within the answers", async (t) => {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  const show = (results: object[], more = {}) =>
    p.evaluate((patch) => (window as any).tv("results", patch), {
      question: wish,
      results,
      ...more,
    });
  const all = crowd(40, ["A knife"]).map(({ answer }, i) => ({
    answer: answer + " " + i,
    points: 0,
  }));
  await show(all);
  const next = p.getByRole("button", { name: "Next answers" });
  while (await next.isEnabled()) await next.click();
  await p.evaluate("window.calls=[]");
  await p.getByRole("button", { name: "Hide A knife 39" }).click();
  const [call] = await p.evaluate<any[]>("window.calls");
  assert.equal(call.params.word, "a knife 39");
  // Whoever wrote a hidden note did answer, also when no note is left.
  const hidden = { hasHiddenWords: true, count: 40, participants: 41 };
  for (const left of [3, 0]) {
    await show(all.slice(0, left), hidden);
    assert.equal(await p.locator(".note").count(), left);
    assert.equal(
      await p.locator(".live-summary p").innerText(),
      "40 responses · 1 skipped",
    );
    assert.equal(await p.getByText("Nobody wrote anything").count(), 0);
    await p.getByRole("button", { name: "Show all" }).waitFor();
  }
});

test("a phone tells before writing whether names are shown, and reads every note", async (t) => {
  const p = await setup(t);
  const me = { name: "Flo", score: 0 };
  const show = (phase: string, patch: object) =>
    p.evaluate(([phase, patch]) => (window as any).tv(phase, patch, false), [
      phase,
      { me, ...patch },
    ] as const);
  await show("question", { question: wish });
  await p.getByText("Nobody sees who wrote what.").waitFor();
  await show("question", { question: { ...wish, named: true } });
  await p.getByText("Your name stands beside it.").waitFor();
  const field = p.getByLabel("Your answer");
  assert.equal(await field.getAttribute("maxlength"), "180");
  const { width } = (await field.boundingBox())!;
  assert.ok(width > 320, "room to write, not " + width);
  await field.fill("  ");
  assert.ok(await p.getByRole("button", { name: "Submit" }).isDisabled());
  await p.evaluate("window.calls=[]");
  await field.fill("x".repeat(180));
  await p.getByRole("button", { name: "Submit" }).click();
  const [call] = await p.evaluate<any[]>("window.calls");
  assert.equal(call.params.answer, "x".repeat(180));
  await p.setViewportSize({ width: 360, height: 640 });
  await show("results", { question: wish, results: crowd(100) });
  assert.equal(await p.locator(".note").count(), 100);
  assert.equal(await p.getByRole("button", { name: /^Hide/ }).count(), 0);
  assert.equal(await p.evaluate(() => document.body.scrollWidth), 360);
  // A phone does not hear that a host has hidden every note, only that 100
  // players answered.
  await show("results", { question: wish, results: [], count: 100 });
  await p.getByText("100 responses · 0 skipped").waitFor();
  assert.equal(await p.getByText("Nobody wrote anything").count(), 0);
});

test("a meme leaves room for the results on a co-host's phone", async (t) => {
  const p = await setup(t);
  const meme = { image, text: "Well done", motion: "pop" };
  const footer = p.locator("footer");
  for (const [width, height] of [
    [375, 667],
    [360, 640],
  ]) {
    await p.setViewportSize({ width, height });
    for (const paused of [false, true]) {
      const heights = [];
      for (const more of [{}, { meme }]) {
        await p.evaluate(
          ([patch, paused, more]) => {
            const deadline = paused ? 0 : Date.now() + 20_000;
            const tv = (window as any).tv;
            tv("results", { ...patch, paused, deadline, ...more });
          },
          [
            { auto: 20, results: [], count: 0 },
            paused,
            { question: { ...picture, ...more } },
          ] as const,
        );
        heights.push((await footer.boundingBox())!.height);
      }
      assert.equal(heights[1], heights[0], `${width} px, paused ${paused}`);
      assert.ok(heights[1] <= height / 4);
    }
  }
  await p.evaluate("window.calls=[]");
  await p.getByRole("button", { name: "Replay meme" }).click();
  await p.locator(".meme").waitFor({ state: "attached" });
  assert.deepEqual(await p.evaluate("window.calls"), []);
});

test("a phone without a minus sign on its keyboard can still answer below zero", async (t) => {
  const p = await setup(t);
  const field = p.getByLabel("Your answer");
  const sign = p.getByRole("button", { name: "Change the sign" });
  const answer = async (text: string, presses: number) => {
    await p.evaluate("window.show('text',0); window.show('number',0)");
    await field.focus();
    await field.pressSequentially(text.slice(0, 1));
    for (let i = 0; i < presses; i++) await sign.click();
    // The keyboard stays open, and writing goes on where it was.
    await p.keyboard.type(text.slice(1));
    await p.getByRole("button", { name: "Submit" }).click();
    return await p.evaluate("window.votes");
  };
  assert.deepEqual(await answer("3,5", 1), ["-3.5"]);
  assert.deepEqual(await answer("3,5", 2), ["3.5"]);
  assert.deepEqual(await answer("−12", 1), ["12"]);
  await p.evaluate("window.show('text',0); window.show('number',0)");
  await sign.click();
  assert.equal(await field.inputValue(), "-");
  assert.ok(await p.getByRole("button", { name: "Submit" }).isDisabled());
  assert.equal(await p.getByRole("alert").count(), 0, "nothing is wrong yet");
  await p.keyboard.type("7");
  assert.ok(await p.getByRole("button", { name: "Submit" }).isEnabled());
  assert.equal(await p.evaluate(() => document.body.scrollWidth), 360);
  await p.evaluate("window.show('text',0)");
  assert.equal(await sign.count(), 0);
});

test("a late join reply cannot replace a newer identity after leaving the screen", async (t) => {
  const page = await setup(t);
  await page.evaluate("window.tv(null,{},false); window.silent=true");
  await page.getByLabel("Nickname").fill("Mimi");
  await page.getByRole("button", { name: "Join game" }).click();
  await page.evaluate(() => {
    (window as any).show("single");
    localStorage.setItem(
      "player-123456",
      JSON.stringify({ name: "New player", token: "new-token" }),
    );
    (window as any).reply(null, { token: "old-token" });
  });
  assert.deepEqual(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("player-123456")!),
    ),
    { name: "New player", token: "new-token" },
  );
});
