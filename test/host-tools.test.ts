import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser } from "playwright";
import { click, draft, evening, question } from "./evening.ts";

// A host's buttons on the shared screen, played with real phones' pages.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

test("after a question the host ends with a podium, or closes without saving", async (t) => {
  const quiz = draft({ questions: [question(), question()] });
  const { api, host, player } = await evening(t, browser, quiz);
  for (const choice of ["Close without saving", "Show podium"]) {
    const { page, pin } = await host("Draft");
    const phone = await player(pin, "Ari");
    await page.getByText("1 joined").waitFor();
    await click(page, "Start quiz");
    await phone.locator("button.vote-tile").first().click();
    await click(page, "Reveal answers");
    await page.locator(".live-results").waitFor();
    await click(page, "End game");
    const dialog = page.getByRole("dialog", { name: "End the game" });
    await dialog.waitFor();
    // Escape and the last button both leave the game as it was.
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await click(page, "End game");
    await click(page, "Keep playing");
    await dialog.waitFor({ state: "hidden" });
    assert.equal((await api("library")).reports.length, 0);
    await click(page, "End game");
    await click(page, choice);
    if (choice === "Show podium") {
      for (const screen of [page, phone])
        await screen.getByText("Final scores").waitFor();
      await click(page, "Finish");
    }
    await page.getByRole("heading", { name: "My quizzes" }).waitFor();
    await phone.getByText("The host closed this game.").waitFor();
  }
  const { reports } = await api("library");
  assert.equal(reports.length, 1);
  const { rounds } = await api("report", { id: reports[0].id });
  assert.equal(rounds.length, 1);
});

test("a co-host on a phone removes a player, who joins again under a new name", async (t) => {
  const { api, open, host, player } = await evening(t, browser, draft());
  const { page, pin } = await host("Draft");
  const phone = await player(pin, "Silly");
  await player(pin, "Bo");
  await page.getByText("2 joined").waitFor();
  // A paired device opens the running game from its library.
  const { key } = await api("pair");
  const cohost = await open("/#pair=" + key);
  await click(cohost, "Resume game " + pin);
  await cohost.getByText("2 joined").waitFor();
  const name = cohost.getByRole("button", { name: "Remove Silly" });
  assert.equal(await cohost.evaluate(() => document.body.scrollWidth), 375);
  cohost.once("dialog", (dialog) => dialog.dismiss());
  await name.click();
  await name.waitFor();
  assert.equal(await page.getByText("2 joined").count(), 1);
  cohost.once("dialog", (dialog) => dialog.accept());
  await name.click();
  await page.getByText("1 joined").waitFor();
  await phone.getByText("The host removed you.").waitFor();
  // Neither a new connection nor a reload brings the old name back.
  await phone.reload();
  await phone.getByLabel("Nickname").fill("Ari");
  await click(phone, "Join game");
  await phone.getByText("2 joined").waitFor();
  await page.getByRole("button", { name: "Remove Ari" }).waitFor();
  assert.equal(await phone.getByRole("button").count(), 0);
});

test("a host closes the door and opens it again without disturbing the phones", async (t) => {
  const quiz = draft({ questions: [question(), question()] });
  const { host, player } = await evening(t, browser, quiz);
  const { page, pin } = await host("Draft");
  const ari = await player(pin, "Ari");
  await page.getByText("1 joined").waitFor();
  const door = page.getByLabel("New players can join");
  // The box shows what the server has decided.
  await door.click();
  await page.locator(".door input:not(:checked)").waitFor();
  const bo = await player(pin, "Bo");
  await bo.getByText("The host does not let in any new players").waitFor();
  await click(page, "Start quiz");
  await ari.locator("button.vote-tile").first().waitFor();
  assert.equal(await door.isChecked(), false);
  // Someone who has joined can still come back.
  await ari.reload();
  await ari.locator("button.vote-tile").first().waitFor();
  assert.equal(await ari.getByLabel("New players can join").count(), 0);
  await door.click();
  await page.locator(".door input:checked").waitFor();
  await click(bo, "Join game");
  await bo.locator("button.vote-tile").first().waitFor();
  await page.getByText("0 / 2 answered").waitFor();
});
