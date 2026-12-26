import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Locator, Page } from "playwright";
import { setup } from "./stage.ts";
import { confirmDialog } from "./dialog.ts";
import { teamNames, teamRoster } from "../src/teams.ts";
import type { Rank, State, Team } from "../src/types.ts";

// What people see of teams, with states that the test makes up. The rules are in
// teams.test.ts, a real server is in team-play.test.ts and team-evening.test.ts.

const [owls, foxes, bats] = teamNames;
const TV = [
  [1280, 720],
  [1280, 800],
  [1920, 1080],
] as const;
const phone = [390, 844] as const;

const short = (i: number) => "P" + i;
// As long as a name can be, and different only at the end.
const long = (i: number) =>
  "LongNicknameNumber".padEnd(21, "W") + String(i).padStart(3, "0");

const image =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='500' height='400'%3E%3Crect width='500' height='400' fill='%23ff9955'/%3E%3C/svg%3E";
const photos = {
  type: "picture" as const,
  prompt: "Which of these four cities is the capital of France?",
  image,
  correct: [1],
  seconds: 20,
  options: ["Rome", "Paris", "Oslo", "Tokyo"].map((text) => ({ text, image })),
};

// The players of a room, and how many of them are in each team. Whoever is left
// over has not chosen.
function guests(sizes: number[], count: number, nameOf = short) {
  const places = sizes.flatMap((size, team) => Array<number>(size).fill(team));
  const ranks: Rank[] = Array.from({ length: count }, (_, i) => ({
    name: nameOf(i),
    score: 1000 * (count - i),
    animal: i % 2 ? "raccoon" : "firefly",
  }));
  const members = ranks.map(({ name }, i) => ({
    name,
    team: teamNames[places[i]],
    since: 0,
  }));
  return {
    ranks,
    teams: teamRoster(teamNames.slice(0, sizes.length), members),
  };
}
const scored = (teams: Team[], ...scores: number[]) =>
  teams.map((team, i) => ({ ...team, score: scores[i] }));

async function stage(t: TestContext, [width, height]: readonly number[]) {
  const page = await setup(t);
  await page.setViewportSize({ width, height });
  const show = (phase: State["phase"], patch: Partial<State>, host = true) =>
    page.evaluate(
      ({ phase, patch, host }) => (window as any).tv(phase, patch, host),
      { phase, patch, host },
    );
  const sent = (event: string) =>
    page.evaluate(
      (event) =>
        (window as any).calls
          .filter((call: { event: string }) => call.event === event)
          .map(({ params }: { params: object }) => params),
      event,
    );
  return { page, show, sent };
}

const scrolls = (page: Page) =>
  page.evaluate(() => ({
    down: document.documentElement.scrollHeight > innerHeight + 1,
    sideways: document.documentElement.scrollWidth > innerWidth,
  }));
const still = { down: false, sideways: false };

// Whole on the screen, and with nothing else on top of its middle.
const inView = (item: Locator) =>
  item.evaluate((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect();
    const hit = document.elementFromPoint(
      (left + right) / 2,
      (top + bottom) / 2,
    );
    return (
      left >= 0 &&
      top >= 0 &&
      right <= innerWidth &&
      bottom <= innerHeight &&
      (el.contains(hit) || !!hit?.contains(el))
    );
  });
async function allInView(items: Locator, count: number, message: string) {
  assert.equal(await items.count(), count, message);
  for (const item of await items.all())
    assert.ok(await inView(item), message + ": " + (await item.innerText()));
}

test("without teams, the choice in the lobby is all that anyone sees of them", async (t) => {
  const { page, show, sent } = await stage(t, [1280, 800]);
  const words = () => page.locator("body").innerText();
  await show("lobby", {});
  const choice = page.getByRole("combobox", { name: "Teams" });
  assert.equal(await choice.inputValue(), "0");
  assert.deepEqual(await choice.locator("option").allTextContents(), [
    "No teams",
    "2 teams",
    "3 teams",
    "4 teams",
    "5 teams",
    "6 teams",
  ]);
  const teams = page.locator("[class*=team]:not(.team-count)");
  assert.equal(await teams.count(), 0);
  await choice.selectOption({ label: "3 teams" });
  const lobby = { pin: "123456", index: 0, phase: "lobby" };
  assert.deepEqual(await sent("teams"), [{ ...lobby, count: 3 }]);
  await show("lobby", guests([0, 0, 0], 0));
  assert.equal(await choice.inputValue(), "3");
  await choice.selectOption({ label: "No teams" });
  assert.deepEqual((await sent("teams")).at(-1), { ...lobby, count: 0 });
  await page.evaluate("window.fire('disconnect')");
  assert.ok(await choice.isDisabled());
  const { ranks } = guests([], 8);
  for (const phase of ["lobby", "question", "results", "finished"] as const) {
    await show(phase, { ranks, results: [], me: ranks[0] }, false);
    assert.doesNotMatch(await words(), /team/i, phase);
    if (phase !== "lobby") {
      await show(phase, { ranks, results: [] });
      assert.doesNotMatch(await words(), /team/i, phase);
    }
    assert.equal(await teams.count(), 0, phase);
  }
});

test("the shared lobby shows every team with its players, and who has none yet", async (t) => {
  const { page, show, sent } = await stage(t, [1280, 800]);
  await show("lobby", guests([2, 1, 0], 5));
  const teams = page.getByRole("list", { name: "Teams" }).locator("> li");
  const said = (await teams.allInnerTexts()).map((text) =>
    text.split(/\s*\n\s*/),
  );
  assert.deepEqual(said, [
    [owls, "2 players", "P0", "P1"],
    [foxes, "1 player", "P2"],
    [bats, "Nobody yet"],
  ]);
  const waiting = page.getByRole("region", { name: "No team yet" });
  assert.match(await waiting.innerText(), /P3\s+P4/);
  // Each team has a picture of its own, beside its name.
  await show("lobby", guests([0, 0, 0, 0, 0, 0], 0));
  const marks = await page
    .locator("[data-team] svg")
    .evaluateAll((all) => all.map((svg) => svg.innerHTML));
  assert.equal(new Set(marks).size, 6);
  assert.equal(await waiting.count(), 0);
  // A host can remove someone from a team, and someone who has none.
  await show("lobby", guests([2, 1, 0], 5));
  for (const name of ["P2", "P4"]) {
    const question = `Remove ${name}? They can join again with a new name.`;
    await confirmDialog(page, question, true, () =>
      page.getByRole("button", { name: "Remove " + name }).click(),
    );
    const { name: removed } = (await sent("remove")).at(-1);
    assert.equal(removed, name);
  }
});

test("a full lobby shows every team and Start quiz without scrolling the page", async (t) => {
  const { page, show } = await stage(t, TV[0]);
  const rooms: [number[], number][] = [
    [[12, 12], 24],
    [[4, 4, 4, 4, 4, 4], 24],
    [[19, 1, 0, 2, 1, 0], 24],
    [[0, 0, 0, 0, 0, 0], 24],
    [[30, 20, 10, 15, 5, 9], 100],
  ];
  for (const [width, height] of TV) {
    await page.setViewportSize({ width, height });
    for (const [sizes, count] of rooms) {
      const room = [width, height, sizes, count].join(" ");
      await show("lobby", {
        ...guests(sizes, count, long),
        title: "The really long quiz of the long night by the sea",
        secret: true,
      });
      assert.deepEqual(await scrolls(page), still, room);
      const names = page.locator("[data-team] h3");
      await allInView(names, sizes.length, room);
      await allInView(
        page.getByRole("button", { name: "Start quiz" }),
        1,
        room,
      );
      assert.equal(await page.locator(".live-roster span").count(), count);
    }
  }
});

test("in a low window or on a phone, the lobby scrolls out of sight behind Start quiz", async (t) => {
  const { page, show } = await stage(t, phone);
  const bar = page.locator(".live-start");
  const { ranks } = guests([], 60);
  const rooms = { players: { ranks }, teams: guests([4, 4, 4], 12, long) };
  for (const [width, height] of [[1000, 600], phone]) {
    await page.setViewportSize({ width, height });
    for (const [who, room] of Object.entries(rooms))
      for (const cover of [undefined, image]) {
        await show("lobby", { ...room, cover });
        const at = [who, width, height, cover ? "with a cover" : ""].join(" ");
        await allInView(
          page.getByRole("button", { name: "Start quiz" }),
          1,
          at,
        );
        const [, alpha = "1"] = (
          await bar.evaluate((el) => getComputedStyle(el).backgroundColor)
        ).match(/(?:rgba\(.*, |\/ )([\d.]+)\)/) ?? [""];
        assert.ok(Number(alpha) > 0.9, `${at}: ${alpha} covers too little`);
      }
  }
});

test("a phone chooses a team in the lobby, sees it and can change", async (t) => {
  const { page, show, sent } = await stage(t, phone);
  const room = guests([2, 1, 0], 4);
  const { ranks } = room;
  const teams = page.getByRole("group", { name: "Choose your team" });
  await show("lobby", { ...room, me: ranks[3] }, false);
  assert.match(await teams.innerText(), /smallest team/);
  const button = (name: string) => page.getByRole("button", { name });
  assert.equal(await button("Owls, 2 players, P0 and P1").count(), 1);
  assert.equal(await button("Bats, nobody yet").count(), 1);
  assert.equal(await page.locator("[aria-pressed=true]").count(), 0);
  await button(foxes).click();
  assert.deepEqual(await sent("team"), [{ pin: "123456", team: foxes }]);
  const mine = { ...guests([2, 2, 0], 4), me: ranks[3] };
  await show("lobby", mine, false);
  await page.getByText("You are in the Foxes").waitFor();
  const pressed = page.locator("[aria-pressed=true]");
  assert.equal(await pressed.count(), 1);
  assert.match(await pressed.innerText(), /Foxes/);
  // A mark as well as the color.
  assert.equal(await pressed.locator("svg.lucide-check").count(), 1);
  // The keyboard keeps its place while the answer is on its way.
  await page.evaluate("window.silent = true");
  await button(bats).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  assert.equal((await sent("team")).length, 2, "one press, one message");
  assert.ok(await button(bats).evaluate((el) => el === document.activeElement));
  await page.evaluate("window.fire('disconnect')");
  await button(owls).click({ force: true });
  assert.equal((await sent("team")).length, 2, "nothing is sent offline");
});

test("six teams fit a phone, with a room of long names", async (t) => {
  const { page, show } = await stage(t, phone);
  for (const sizes of [
    [4, 4, 4, 4, 4, 4],
    [19, 1, 0, 2, 1, 0],
    [12, 12],
  ]) {
    const room = guests(sizes, 24, long);
    await show("lobby", { ...room, me: room.ranks[0], secret: true }, false);
    assert.equal((await scrolls(page)).sideways, false);
    const buttons = page.locator(".team-picker button");
    await allInView(buttons, sizes.length, sizes.join());
    for (const button of await buttons.all()) {
      const { width, height } = (await button.boundingBox())!;
      assert.ok(width >= 44 && height >= 44, `${width} × ${height}`);
      const cut = await button.evaluate(
        (el) => el.scrollWidth > el.clientWidth,
      );
      assert.equal(cut, false, "text runs out of the button");
    }
  }
});

test("a phone shows its team beside its own points, and only when they are known", async (t) => {
  const { page, show } = await stage(t, phone);
  const { ranks, teams } = guests([1, 2], 3);
  const known = {
    ranks,
    teams: scored(teams, 1500, 1500 / 7),
    me: ranks[2],
    results: [],
    question: photos,
  };
  const team = page.locator("header .my-team");
  const told = async (phase: State["phase"], patch: Partial<State> = {}) => {
    await show(phase, { ...known, ...patch }, false);
    return (await team.innerText()).replace(/\s+/g, " ");
  };
  // Someone who came late learns the team while the question is open.
  assert.equal(await told("question"), "Your team: Foxes 214 pts");
  for (const phase of ["results", "card", "finished"] as const)
    assert.equal(await told(phase), "Your team: Foxes 214 pts #2 of 2", phase);
  // The owl keeps everyone in suspense, and secret standings stay secret.
  for (const phase of ["golden", "locked", "spotlight"] as const)
    assert.equal(await told(phase), "Your team: Foxes", phase);
  for (const phase of ["question", "results", "card"] as const) {
    const secret = { secret: true, teams: scored(teams, 0, 0) };
    assert.equal(await told(phase, secret), "Your team: Foxes", phase);
    assert.doesNotMatch(await page.locator("body").innerText(), /Owls/);
  }
  // The shared screen belongs to nobody.
  await show("results", { ...known, me: undefined });
  assert.equal(await team.count(), 0);
});

test("teams come first on the results, and the players are one press away", async (t) => {
  const { page, show } = await stage(t, [1280, 800]);
  const { ranks, teams } = guests([2, 1, 1], 4);
  const [a, b, c] = scored(teams, 2000 / 3, 2000 / 3, 100);
  const moved = [{ ...a, movement: 0 }, b, { ...c, movement: -2 }];
  const state = { ranks, teams: moved, results: [] };
  const view = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const rows = page.locator(".live-board li");
  const read = async () =>
    (await rows.allInnerTexts()).map((text) => text.replace(/\s+/g, " "));
  const places = () =>
    rows.evaluateAll((all) => all.map((li) => (li as HTMLLIElement).value));
  for (const host of [true, false]) {
    await show("results", { ...state, ...(!host && { me: ranks[2] }) }, host);
    assert.equal(await view("Teams").getAttribute("aria-pressed"), "true");
    assert.deepEqual(await read(), [
      "Owls 2 players 667",
      "Foxes 1 player 667",
      "Bats 1 player 100",
    ]);
    assert.deepEqual(await places(), [1, 1, 3]);
    assert.equal(await page.getByLabel("Down 2 places").count(), 1);
    const own = await rows.evaluateAll((all) =>
      all.map((li) => li.classList.contains("mine")),
    );
    assert.deepEqual(own, [false, !host, false]);
    await view("Players").click();
    assert.equal(await view("Players").getAttribute("aria-pressed"), "true");
    assert.equal(await view("Teams").getAttribute("aria-pressed"), "false");
    assert.deepEqual(await read(), [
      "P0 4,000",
      "P1 3,000",
      "P2 2,000",
      "P3 1,000",
    ]);
    // The next question starts with the teams again.
    await show("question", state, host);
  }
  await show("results", {
    ...state,
    secret: true,
    teams: scored(teams, 0, 0, 0),
  });
  assert.equal(await view("Teams").count(), 0);
  assert.equal(await rows.count(), 0);
});

test("the podium belongs to the teams, with the names of their players", async (t) => {
  const { page, show } = await stage(t, [1280, 800]);
  const { ranks, teams } = guests([4, 2, 1, 1], 8);
  const steps = page.locator(".live-podium > div");
  const read = async (items: Locator) =>
    (await items.allInnerTexts()).map((text) => text.replace(/\s+/g, " "));
  // Three level winners and a fourth, who is not on a step.
  const tied = { ranks, teams: scored(teams, 900, 900, 500, 500) };
  await show("finished", tied);
  assert.deepEqual(await read(steps), [
    "Owls P0, P1 and 2 more 900 1",
    "Foxes P4 and P5 900 1",
    "Bats P6 500 3",
  ]);
  const rest = page.locator(".live-board li");
  assert.deepEqual(await read(rest), ["Badgers P7 500"]);
  assert.equal(await rest.getAttribute("value"), "3");
  await show("finished", { ranks, teams: scored(teams, 0, 0, 0, 0) });
  assert.equal(await page.getByLabel("Joint winner").count(), 1);
  await page.getByRole("button", { name: "Players", exact: true }).click();
  assert.deepEqual(await read(steps), [
    "P0 8,000 1",
    "P1 7,000 2",
    "P2 6,000 3",
  ]);
  // Everyone may have chosen the same team.
  await show("question", {});
  await show("finished", { ranks, teams: scored(guests([8], 8).teams, 4500) });
  assert.deepEqual(await read(steps), ["Owls P0, P1 and 6 more 4,500 1"]);
  assert.equal(await rest.count(), 0);
});

test("six teams and a full room fit the shared screen in both standings", async (t) => {
  const { page, show } = await stage(t, TV[0]);
  for (const [width, height] of TV) {
    await page.setViewportSize({ width, height });
    for (const count of [24, 100]) {
      const room = guests([count - 6, 1, 1, 1, 1, 2], count, long);
      const teams = scored(room.teams, 12345.6, 12345.4, 900, 90, 9, 0);
      const moves = teams.map((team) => ({ ...team, movement: -5 }));
      for (const phase of ["results", "finished"] as const) {
        const state = { ranks: room.ranks, teams: moves, results: [] };
        await show(phase, { ...state, question: photos });
        await page.evaluate(() =>
          Promise.all(Array.from(document.images, (img) => img.decode())),
        );
        for (const view of ["Teams", "Players"]) {
          const name = [phase, view, width, height, count].join(" ");
          const button = page.getByRole("button", { name: view, exact: true });
          await button.click();
          assert.deepEqual(await scrolls(page), still, name);
          const list = page.locator(".live-board ol");
          const whole = await list.evaluate(
            (ol) =>
              ol.scrollHeight <= ol.clientHeight + 1 &&
              ol.scrollWidth <= ol.clientWidth + 1,
          );
          assert.ok(whole, "every row fits: " + name);
          if (view === "Teams")
            await allInView(
              page.locator(".live-board li, .live-podium > div"),
              6,
              name,
            );
        }
      }
    }
  }
});

test("six teams and long names fit the results and podium of a phone", async (t) => {
  const { page, show } = await stage(t, phone);
  const room = guests([18, 1, 1, 1, 1, 2], 24, long);
  const teams = scored(room.teams, 12345.6, 12345.4, 900, 90, 9, 0);
  for (const width of [390, 320])
    for (const phase of ["results", "finished"] as const) {
      await page.setViewportSize({ width, height: 844 });
      const state = { ranks: room.ranks, teams, results: [], question: photos };
      await show(phase, { ...state, me: room.ranks[0] }, false);
      for (const view of ["Teams", "Players"]) {
        const button = page.getByRole("button", { name: view, exact: true });
        await button.click();
        assert.equal((await scrolls(page)).sideways, false, phase + width);
        const { height } = (await button.boundingBox())!;
        assert.ok(height >= 44, "touch size " + height);
      }
    }
});
