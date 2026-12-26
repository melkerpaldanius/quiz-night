import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { PNG } from "pngjs";
import { party, room } from "./room.ts";
import { setup } from "./stage.ts";

// What a host presses during a game, on states made up by the test.

const typedRound = (words: string[], right = "Beethoven") => ({
  question: { type: "text", prompt: "Who?", options: [], correct: right },
  participants: words.length,
  results: words.map((answer, i) => ({
    answer,
    name: "Player " + i,
    points: answer === right ? 1000 : 0,
  })),
});

test("a host's choices for typed answers say what they do, and fit the screen", async (t) => {
  const p = await setup(t);
  const long = "A very long answer without an end ".repeat(5).trim();
  const words = ["Beethoven", "Bethoven", "Bethoven", long];
  for (let i = 0; i < 96; i++) words.push("Composer " + i);
  const ranks = words.map((_, i) => ({ name: "Player " + i, score: 0 }));
  for (const [width, height] of [
    [1280, 720],
    [800, 600],
    [375, 667],
  ]) {
    await p.setViewportSize({ width, height });
    await p.evaluate((data) => (window as any).tv("results", data), {
      ...typedRound(words),
      ranks,
    });
    const chips = p.locator(".live-cloud button");
    assert.equal(await chips.count(), 98);
    assert.equal(
      await p.locator(".live-cloud [data-verdict=right]").innerText(),
      "beethoven ×1",
    );
    assert.equal(
      await p.evaluate(() => document.body.scrollWidth),
      width,
      "sideways scrolling at " + width,
    );
    const next = p.getByRole("button", { name: "Next question" });
    if (width === 1280) {
      const box = (await next.boundingBox())!;
      assert.ok(box.y + box.height <= height, "the next step is out of view");
    }
  }
  await p
    .getByRole("button", { name: "bethoven ×2, count as right", exact: true })
    .click();
  assert.deepEqual(await p.evaluate("window.calls.at(-1)"), {
    event: "approve",
    params: {
      pin: "123456",
      index: 0,
      phase: "results",
      answer: "bethoven",
      approved: true,
    },
  });
});

test("an approved answer can be taken back, and nothing is offered without wrong answers", async (t) => {
  const p = await setup(t);
  const show = (data: object, host = true) =>
    p.evaluate(([data, host]) => (window as any).tv("results", data, host), [
      data,
      host,
    ] as const);
  const hint = p.getByText("Select an answer to count it as right");
  const round = typedRound(["Beethoven", "Bethoven"]);
  round.results[1].points = 1000;
  await show({ ...round, approved: ["bethoven"] });
  await hint.waitFor();
  const chip = p.locator(".live-cloud button");
  assert.equal(await chip.getAttribute("aria-pressed"), "true");
  await chip.click();
  const { params } = (await p.evaluate("window.calls.at(-1)")) as {
    params: { approved: boolean };
  };
  assert.equal(params.approved, false);
  // Offline there is nobody to tell.
  await p.evaluate("window.fire('disconnect')");
  assert.equal(await chip.isDisabled(), true);
  await show(typedRound(["Beethoven"]));
  assert.equal(await hint.count(), 0);
  assert.equal(await chip.count(), 0);
  await show(typedRound([]));
  assert.equal(await hint.count(), 0);
  // A word cloud has no right answer, and a phone no say.
  const cloud = typedRound(["Sunny"]);
  cloud.question.type = "cloud";
  await show(cloud);
  await p.getByText("sunny ×1").waitFor();
  assert.equal(await chip.getAttribute("aria-label"), "Hide sunny ×1");
  assert.equal(await chip.getAttribute("aria-pressed"), null);
  assert.equal(await hint.count(), 0);
  await show(
    { ...typedRound(["Bethoven"]), me: { name: "Player 0", score: 0 } },
    false,
  );
  await p.getByText("bethoven ×1").waitFor();
  assert.equal(await chip.count(), 0);
  assert.equal(await hint.count(), 0);
});

test("skipping asks first and identifies the confirmed question", async (t) => {
  const page = await setup(t);
  await page.evaluate(() => (window as any).tv("question"));
  const skip = page.getByRole("button", { name: "Skip question" });
  for (const accept of [false, true]) {
    const prompt = new Promise<string>((resolve) =>
      page.once("dialog", async (dialog) => {
        const message = dialog.message();
        await (accept ? dialog.accept() : dialog.dismiss());
        resolve(message);
      }),
    );
    await skip.click();
    assert.match(await prompt, /Skip this question\?/);
    const calls = await page.evaluate(
      "window.calls.filter(call => call.event === 'skip')",
    );
    assert.deepEqual(
      calls,
      accept
        ? [
            {
              event: "skip",
              params: { pin: "123456", index: 0, phase: "question" },
            },
          ]
        : [],
    );
  }
  await page.evaluate(() => (window as any).tv("results"));
  assert.equal(await skip.count(), 0);
});

test("approving an answer does not play the meme again", async (t) => {
  const p = await setup(t);
  const round = typedRound(["Bethoven"]);
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const question = {
    ...round.question,
    meme: { image, text: "", motion: "pop" },
  };
  const show = (points: number, approved?: string[]) =>
    p.evaluate((data) => (window as any).tv("results", data), {
      ...round,
      question,
      results: [{ ...round.results[0], points }],
      approved,
    });
  await show(0);
  await p.locator(".meme[data-playing]").waitFor();
  await p.evaluate(() => {
    document.querySelector<HTMLElement>(".meme")!.dataset.same = "yes";
  });
  await show(1000, ["bethoven"]);
  await p.locator(".live-cloud [aria-pressed=true]").waitFor();
  assert.equal(await p.locator(".meme[data-same]").count(), 1);
});

// Shows a screen and gives the page a way to press where the mouse already is,
// as the second half of a double-click does.
async function hostScreen(t: TestContext) {
  const p = await setup(t);
  await p.setViewportSize({ width: 1280, height: 720 });
  const show = (phase: string, patch: object = {}, host = true) =>
    p.evaluate(
      ([phase, patch, host]) => (window as any).tv(phase, patch, host),
      [phase, patch, host] as const,
    );
  const sent = () =>
    p.evaluate(() =>
      (window as any).calls
        .map((c: any) => c.event)
        .filter((event: string) => event !== "resume"),
    );
  return { p, show, sent };
}

test("the second half of a double-click does not reach the next screen", async (t) => {
  const { p, show, sent } = await hostScreen(t);
  const results = { results: [], participants: 8 };
  const press = async (name: string) => {
    const box = (await p.getByRole("button", { name }).boundingBox())!;
    await p.mouse.click(box.x + 40, box.y + box.height / 2);
  };
  await show("results", results);
  await p.getByRole("button", { name: "Next question" }).click();
  assert.deepEqual(await sent(), ["next"]);
  await show("question", { index: 1 });
  await press("Reveal answers");
  assert.deepEqual(await sent(), ["next"], "the question was closed at once");
  await p.getByRole("button", { name: "Reveal answers" }).click();
  assert.deepEqual(await sent(), ["next", "next"]);
  await show("results", { ...results, index: 1 });
  await p.getByRole("button", { name: "Show podium" }).click();
  await show("finished");
  await press("Finish");
  assert.deepEqual(await sent(), ["next", "next", "next"], "no podium left");
  await p.getByRole("button", { name: "Finish" }).click();
  assert.equal((await sent()).at(-1), "end");
});

test("a double-click on a typed answer approves it once", async (t) => {
  const { p, show, sent } = await hostScreen(t);
  const round = typedRound(["Bethoven"]);
  await show("results", round);
  const chip = p.locator(".live-cloud button");
  await chip.click();
  round.results[0].points = 1000;
  await show("results", { ...round, approved: ["bethoven"] });
  const box = (await chip.boundingBox())!;
  await p.mouse.click(box.x + 40, box.y + box.height / 2);
  assert.deepEqual(await sent(), ["approve"]);
  await chip.click();
  assert.deepEqual(await sent(), ["approve", "approve"]);
});

test("an update of the same screen leaves everyone where they were", async (t) => {
  const { p, show } = await hostScreen(t);
  await p.setViewportSize({ width: 375, height: 500 });
  const round = typedRound(["Bethoven", "Beethoven", "Mozart"]);
  for (const host of [false, true]) {
    const me = host ? {} : { me: { name: "Player 0", score: 0 } };
    await show("results", { ...round, ...me }, host);
    await p.evaluate(() => scrollTo(0, 150));
    await show("results", { ...round, ...me, approved: ["mozart"] }, host);
    assert.equal(await p.evaluate("scrollY"), 150);
    // Only another screen starts at the top.
    await show("question", { ...me, index: 1 }, host);
    assert.equal(await p.evaluate("scrollY"), 0);
  }
});

test("a phone follows its player to another page of the standings", async (t) => {
  const { p, show } = await hostScreen(t);
  const names = Array.from({ length: 15 }, (_, i) => "Player " + i);
  const order = (list: string[]) =>
    list.map((name, i) => ({ name, score: 1500 - 100 * i }));
  const last = { name: "Player 14", score: 100 };
  const results = { results: [], participants: 15 };
  await show("results", { ...results, ranks: order(names), me: last }, false);
  const mine = p.locator(".live-board .mine");
  await mine.waitFor();
  await p.getByText("11–15 of 15").waitFor();
  const first = order([names[14], ...names.slice(0, 14)]);
  await show("results", { ...results, ranks: first, me: first[0] }, false);
  await p.getByText("1–10 of 15").waitFor();
  await mine.waitFor();
  // Whoever looks at another page stays there while the rest move.
  await p.getByRole("button", { name: "Next standings" }).click();
  await show("results", { ...results, ranks: first, me: first[0] }, false);
  await p.getByText("11–15 of 15").waitFor();
});

test("the choice to end holds a game that moves on by itself", async (t) => {
  const { p, show, sent } = await hostScreen(t);
  const results = {
    results: [],
    participants: 8,
    auto: 5,
    deadline: Date.now() + 5_000,
  };
  const press = (name: string) =>
    p.getByRole("button", { name, exact: true }).click();
  // The browser reports a closed dialog a moment later.
  const paused = (paused: boolean) =>
    p.waitForFunction((paused) => {
      const { event, params } = (window as any).calls.at(-1);
      return event === "pause" && params.paused === paused;
    }, paused);
  await show("results", results);
  await press("End game");
  await paused(true);
  await press("Keep playing");
  await paused(false);
  await press("End game");
  await paused(true);
  await p.keyboard.press("Escape");
  await paused(false);
  await press("End game");
  await p.locator("dialog").getByText("Show podium").click();
  assert.equal((await sent()).at(-1), "podium");
  // One that is paused already, or waits for a button, is left alone.
  const before = (await sent()).length;
  for (const patch of [{ paused: true, deadline: 0 }, { auto: undefined }]) {
    await show("results", { ...results, ...patch });
    await press("End game");
    await press("Keep playing");
  }
  assert.equal((await sent()).length, before);
});

test("Start quiz stays in view for every room, title and window", async (t) => {
  const { p, show } = await hostScreen(t);
  const titles = ["Friday", "Friday night trivia for everyone at the office"];
  const start = p.getByRole("button", { name: "Start quiz" });
  for (const [width, height] of [
    [1920, 1080],
    [1280, 720],
    [800, 600],
  ]) {
    await p.setViewportSize({ width, height });
    for (const size of [1, 8, 25, 100])
      for (const title of titles) {
        const ranks = Array.from({ length: size }, (_, i) => ({
          name: "Player number " + i,
          score: 0,
        }));
        const rules = { secret: true, untimed: true };
        await show("lobby", { title, ranks, ...rules });
        const { y, height: tall } = (await start.boundingBox())!;
        const at = `${size} players on ${width}x${height}`;
        assert.ok(y + tall <= height, at);
        const ticket = (await p.locator(".live-ticket").boundingBox())!;
        assert.ok(ticket.y + ticket.height <= height, "the PIN with " + at);
      }
  }
});

test("End game asks before it closes the lobby or a question", async (t) => {
  const { p, show, sent } = await hostScreen(t);
  for (const phase of ["lobby", "question"])
    for (const yes of [false, true]) {
      await show(phase);
      const before = (await sent()).length;
      p.once("dialog", (dialog) => {
        assert.equal(dialog.message(), "Close the game for everyone?");
        void (yes ? dialog.accept() : dialog.dismiss());
      });
      await p.getByRole("button", { name: "End game" }).click();
      const after = (await sent()).slice(before);
      assert.deepEqual(after, yes ? ["end"] : [], phase);
    }
});

test("the game accepts every pace that the lobby offers", async (t) => {
  const { p, show } = await hostScreen(t);
  await show("lobby");
  const offered = await p
    .getByLabel("Next question")
    .locator("option")
    .evaluateAll((all) => all.map((o) => Number((o as any).value)));
  assert.ok(offered.length > 3 && offered.includes(0));
  const game = party(room(), "Ari");
  for (const seconds of offered)
    assert.equal(
      game.control("pace", { seconds }).error,
      undefined,
      seconds + " s",
    );
});

test("climbing is green, falling is not, and every main button can be read", async (t) => {
  const { p, show } = await hostScreen(t);
  await show("results", {
    ranks: [
      { name: "Up", score: 300, movement: 1 },
      { name: "Down", score: 200, movement: -1 },
    ],
    previousOrder: ["Down", "Up"],
    results: [],
    participants: 2,
  });
  const [up, down, mint] = await p.evaluate(() => {
    const colors = [...document.querySelectorAll(".live-board li")].map(
      (row) =>
        (row.getAnimations()[0].effect as KeyframeEffect).getKeyframes()[1]
          .backgroundColor,
    );
    return [...colors, "var(--mint)"];
  });
  assert.equal(up, mint);
  assert.notEqual(down, mint);
  for (const phase of ["lobby", "question", "results", "finished"]) {
    await show(phase, { results: [], participants: 2 });
    const colors = await p
      .locator(".live-tv button:not(.secondary):not([data-waiting])")
      .evaluateAll((all) =>
        all.map((button) => {
          const { color, backgroundColor } = getComputedStyle(button);
          return [color, backgroundColor];
        }),
      );
    assert.ok(colors.length, phase);
    for (const [text, background] of colors)
      assert.ok(contrast(text, background) >= 4.5, `${phase}: ${text}`);
  }
});

// The contrast of two colors, as WCAG defines it.
function contrast(...colors: string[]) {
  const [a, b] = colors.map((color) => {
    const [r, g, b] = color.match(/[\d.]+/g)!.map((part) => {
      const value = Number(part) / 255;
      return value <= 0.04045
        ? value / 12.92
        : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  });
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test("the results under a meme can be used while it plays", async (t) => {
  const { p, show, sent } = await hostScreen(t);
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const round = typedRound(["Bethoven"]);
  const meme = { image, text: "Hello there", motion: "pop" };
  await show("results", { ...round, question: { ...round.question, meme } });
  await p.locator(".meme[data-playing]").waitFor();
  const blocked = await p.evaluate(() => {
    const { x, y, width, height } = document
      .querySelector(".meme-stage")!
      .getBoundingClientRect();
    const at = document.elementFromPoint(x + width / 2, y + height / 2);
    return !!at?.closest(".meme-stage");
  });
  assert.equal(blocked, false);
  await p.locator(".live-cloud button").click();
  assert.deepEqual(await sent(), ["approve"]);
});

test("high contrast keeps questions and answers legible on light and dark themes", async (t) => {
  const { p, show } = await hostScreen(t);
  const toggle = p.getByRole("button", { name: "High contrast" });
  const question = {
    type: "single",
    prompt: "Which day suits you?",
    options: [..."MTWFSU"].map((text) => ({ text })),
  };
  for (const theme of ["#ffffff", "#000000"]) {
    await show("question", { theme, question });
    assert.equal(await toggle.count(), 1);
    for (const high of [false, true]) {
      assert.equal(await toggle.getAttribute("aria-pressed"), String(high));
      const rows = await p.evaluate(() => {
        // Composite the translucent tiles over the actual themed backdrop.
        const ctx = document.createElement("canvas").getContext("2d")!;
        return Array.from(
          document.querySelectorAll(".live-prompt h1,.vote-tile,.vote-tile b"),
          (el) => {
            const { color, backgroundColor, borderWidth } =
              getComputedStyle(el);
            const parents: Element[] = [];
            for (let node: Element | null = el; node; node = node.parentElement)
              parents.unshift(node);
            for (const node of parents) {
              ctx.fillStyle = getComputedStyle(node).backgroundColor;
              ctx.fillRect(0, 0, 1, 1);
            }
            return {
              color,
              background: ctx.getImageData(0, 0, 1, 1).data.join(","),
              backgroundColor,
              borderWidth,
              tile: el.matches(".vote-tile"),
            };
          },
        );
      });
      assert.equal(rows.length, 13);
      for (const row of rows)
        assert.ok(
          contrast(row.color, row.background) >= (high ? 7 : 4.5),
          JSON.stringify(row),
        );
      const tiles = rows.filter((row) => row.tile);
      if (high) {
        assert.equal(new Set(tiles.map((row) => row.background)).size, 6);
        for (const row of tiles) {
          assert.match(row.backgroundColor, /^rgb\(/);
          assert.ok(parseFloat(row.borderWidth) >= 3);
        }
      }
      await toggle.click();
    }
  }
});

test("contrast follows the device, with a remembered override on the host alone", async (t) => {
  const { p, show } = await hostScreen(t);
  const toggle = p.getByRole("button", { name: "High contrast" });
  await show("lobby");
  await toggle.click();
  await p.evaluate("window.show('single')");
  await show("question");
  assert.equal(await toggle.getAttribute("aria-pressed"), "true");
  await p.setViewportSize({ width: 360, height: 640 });
  await show("question", { me: { name: "Flo", score: 0 } }, false);
  assert.equal(await toggle.count(), 0);
  const width = () =>
    p
      .locator(".vote-tile")
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).borderWidth));
  assert.equal(await width(), 1);
  await p.emulateMedia({ contrast: "more" });
  await p.waitForFunction(
    () =>
      parseFloat(
        getComputedStyle(document.querySelector(".vote-tile")!).borderWidth,
      ) >= 3,
  );
  assert.equal(await p.evaluate(() => document.body.scrollWidth), 360);
  await p.evaluate("window.show('single');localStorage.clear()");
  await show("question");
  assert.equal(await toggle.getAttribute("aria-pressed"), "true");
  await toggle.click();
  assert.equal(await width(), 1);
});

test("the host can adjust contrast even if storage is blocked", async (t) => {
  const { p, show } = await hostScreen(t);
  await p.evaluate(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
  });
  await show("lobby");
  const button = p.getByRole("button", { name: "High contrast" });
  await button.click();
  await show("question");
  assert.equal(await button.getAttribute("aria-pressed"), "true");
});

test("cheers fly across the host screen, count without motion and can be turned off", async (t) => {
  const p = await setup(t);
  await p.evaluate("tv('results',{},false)");
  await p.getByRole("button", { name: "Hoot" }).click();
  assert.deepEqual(await p.evaluate("calls.at(-1)"), {
    event: "cheer",
    params: { pin: "123456", index: 0, phase: "results", kind: 2 },
  });
  await p.evaluate("tv('results',{cheersOff:true},false)");
  assert.equal(await p.getByRole("button", { name: "Hoot" }).count(), 0);
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.evaluate("tv('finished');fire('cheers',[4,2,1])");
  assert.equal(await p.locator(".cheer-flight .show-owl").count(), 1);
  await p.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await p.locator(".cheer-flight").isVisible(), false);
  assert.ok(await p.getByText("7 cheers").isVisible());
  await p.getByRole("button", { name: "Cheers" }).click();
  assert.equal(await p.evaluate("calls.at(-1).params.enabled"), false);
});

test("question position is shown between the lobby and the podium", async (t) => {
  const page = await setup(t);
  const position = page.locator("header").getByText("1 / 15", { exact: true });
  for (const phase of ["lobby", "question", "finished"]) {
    await page.evaluate(
      (phase) => (window as any).tv(phase, { total: 15 }),
      phase,
    );
    assert.equal(await position.count(), phase === "question" ? 1 : 0, phase);
  }
});

// How bright the lightest pixel behind an element's words is, from 0 to 1.
async function brightest(page: Page, selector: string) {
  await page.addStyleTag({
    content: selector + "{color:transparent!important}",
  });
  const { data } = PNG.sync.read(await page.locator(selector).screenshot());
  let most = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [0, 1, 2].map((c) => {
      const part = data[i + c] / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    most = Math.max(most, 0.2126 * r + 0.7152 * g + 0.0722 * b);
  }
  return most;
}

test("the cover fills the lobby, and the title can be read on a white picture", async (t) => {
  const p = await setup(t);
  const show = (phase: string, patch: object, host: boolean) =>
    p.evaluate(
      ([phase, patch, host]) => (window as any).tv(phase, patch, host),
      [phase, patch, host] as const,
    );
  await p.setViewportSize({ width: 1280, height: 720 });
  const cover =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='40'%3E%3Crect width='60' height='40' fill='white'/%3E%3C/svg%3E";
  const image = p.locator(".live-lobby .cover-photo img");
  await show("lobby", {}, true);
  assert.equal(await image.count(), 0);
  await show("lobby", { cover }, true);
  await image.evaluate((el: HTMLImageElement) => el.decode());
  const box = (await image.boundingBox())!;
  assert.ok(box.width >= 1280 && box.height >= 600, "the picture is large");
  assert.ok(await p.evaluate(() => document.body.scrollHeight <= 720));
  await p.getByRole("button", { name: "Start quiz" }).click();
  // White words need a background darker than this for a contrast of 4.5.
  assert.ok((await brightest(p, ".live-lobby h1")) <= 1.05 / 4.5 - 0.05);
  await p.getByRole("button", { name: "High contrast" }).click();
  assert.equal(await image.isVisible(), false, "nothing behind the words");
  await show("question", { cover }, true);
  assert.equal(await image.count(), 0);
});

test("lobby names can only be removed while the host is online", async (t) => {
  const page = await setup(t);
  await page.evaluate(() => (window as any).tv("lobby"));
  const remove = page.getByRole("button", { name: "Remove Mimi" });
  assert.equal(await remove.isEnabled(), true);
  await page.evaluate("window.fire('disconnect')");
  assert.equal(await remove.isDisabled(), true);
});

test("the reveal labels the result of an anonymous poll", async (t) => {
  const page = await setup(t);
  await page.evaluate(() =>
    (window as any).tv("spotlight", {
      question: {
        type: "anonymous",
        prompt: "Which city?",
        options: [{ text: "Oslo" }, { text: "Rome" }],
      },
      results: [{ answer: [0], points: 0 }],
    }),
  );
  assert.equal(
    await page.locator(".show-kicker").innerText(),
    "Anonymous poll",
  );
});
