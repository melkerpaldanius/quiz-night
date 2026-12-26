import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { click, draft, evening, question } from "./evening.ts";

// An evening with teams on the real server, from the lobby to the report.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const read = async (items: Locator) =>
  (await items.allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
const pick = (phone: Page, team: string) =>
  phone.getByRole("button", { name: new RegExp("^" + team) }).click();
const teamOn = (phone: Page, text: string) =>
  phone.locator(".my-team").filter({ hasText: text }).waitFor();
const answer = async (phone: Page, i: number) => {
  await phone.locator("button.vote-tile").nth(i).click();
  await phone.locator(".receipt").waitFor();
};

// Ari takes the Owls, Bo changes to them, and Cy has not chosen.
async function chooseTeams(page: Page, ari: Page, bo: Page) {
  await page.getByText("3 joined").waitFor();
  await page.getByRole("combobox", { name: "Teams" }).selectOption("2");
  await pick(ari, "Owls");
  await pick(bo, "Foxes");
  await bo.getByText("You are in the Foxes").waitFor();
  await pick(bo, "Owls");
  await bo.getByText("You are in the Owls").waitFor();
  const teams = page.getByRole("list", { name: "Teams" }).locator("> li");
  await teams.filter({ hasText: "2 players" }).waitFor();
  assert.deepEqual(await read(teams), [
    "Owls 2 players Ari Bo",
    "Foxes Nobody yet",
  ]);
  const waiting = page.getByRole("region", { name: "No team yet" });
  assert.deepEqual(await read(waiting), ["No team yet Cy"]);
}

async function checkReport(page: Page) {
  await click(page, "Reports");
  const list = page.getByRole("list", { name: "Teams" });
  assert.deepEqual(await read(list.locator("li")), [
    "Foxes · 2000 pts Cy, Dee",
    "Owls · 1500 pts Ari, Bo",
  ]);
  const players = page.locator("ol:not([aria-label]) > li");
  assert.equal((await read(players)).length, 4);
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    click(page, "Download standings (CSV)"),
  ]);
  const csv = readFileSync(await file.path(), "utf8");
  assert.match(csv, /^\uFEFFPlace,Player,Points,Team\r\n/);
  assert.match(csv, /4,"Bo",1000,"Owls"/);
}

test("players choose teams, a latecomer finds one, and the report has them all", async (t) => {
  const questions = [question({ seconds: 60 }), question({ seconds: 60 })];
  const quiz = draft({ samePoints: true, questions });
  const { host, player } = await evening(t, browser, quiz);
  const { page, pin } = await host("Draft");
  const ari = await player(pin, "Ari");
  const bo = await player(pin, "Bo");
  const cy = await player(pin, "Cy");
  await chooseTeams(page, ari, bo);

  // Cy never chose, and Dee comes when the question is open already.
  await click(page, "Start quiz");
  await teamOn(cy, "Foxes");
  const dee = await player(pin, "Dee");
  await teamOn(dee, "Foxes");
  const rows = page.locator(".live-board li");
  async function play(...answers: number[]) {
    for (const [i, phone] of [ari, bo, cy, dee].entries())
      await answer(phone, answers[i]);
    await click(page, "Reveal answers");
    await page.locator("[data-phase=results]").waitFor();
    return read(rows);
  }
  assert.deepEqual(await play(0, 1, 0, 0), [
    "Foxes 2 players 1,000",
    "Owls 2 players 500",
  ]);
  await click(page, "Players");
  assert.equal(await rows.count(), 4);
  await teamOn(ari, "500 pts #2 of 2");
  // A phone that comes back is in the same team, with the same points.
  await bo.reload();
  await teamOn(bo, "500 pts #2 of 2");

  await click(page, "Next question");
  assert.deepEqual(await play(0, 0, 0, 0), [
    "Foxes 2 players 2,000",
    "Owls 2 players 1,500",
  ]);
  await click(page, "Show podium");
  for (const screen of [page, ari]) {
    await screen.getByText("Final scores").waitFor();
    const steps = screen.locator(".live-podium strong");
    assert.deepEqual(await read(steps), ["Foxes", "Owls"]);
  }
  await click(page, "Finish");
  await checkReport(page);
});
