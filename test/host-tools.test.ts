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
