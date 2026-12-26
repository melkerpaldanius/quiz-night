import test from "node:test";
import { after, before } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Browser } from "playwright";
import { click, draft, evening } from "./evening.ts";

let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(() => browser?.close());

test("a host approves a phone question before another phone can support it", async (t) => {
  const { api, host, open, player } = await evening(t, browser, draft());
  const { page, pin } = await host("Draft");
  const ari = await player(pin, "Ari");
  const bo = await player(pin, "Bo");
  const { key } = await api("pair");
  const moderator = await open();
  const address = new URL(moderator.url());
  address.hostname = "localhost";
  address.hash = "pair=" + key;
  await moderator.goto(address.href);
  await click(moderator, "Resume game " + pin);
  await click(page, "Open question box");
  const input = ari.getByRole("textbox", {
    name: "Your question for the host",
  });
  await input.fill("What should we play next?");
  await click(ari, "Send question");
  await ari.getByText("2 questions left").waitFor();
  await moderator.getByText("Review questions", { exact: true }).click();
  await moderator.getByText("What should we play next?").waitFor();
  assert.equal(
    await page.getByText("Review questions", { exact: true }).count(),
    0,
  );
  assert.equal(await page.getByText("What should we play next?").count(), 0);
  assert.equal(await bo.getByText("What should we play next?").count(), 0);

  await click(moderator, "Approve");
  await bo.getByText("What should we play next?").waitFor();
  await click(bo, "Support");
  await bo.getByRole("button", { name: "Supported" }).waitFor();
  assert.equal(
    await bo.getByRole("button", { name: "Supported" }).isDisabled(),
    true,
  );
  await click(moderator, "Show on shared screen");
  await page.getByRole("region", { name: "Question from the room" }).waitFor();

  await click(page, "Close question box");
  await ari.getByText("Question box closed").waitFor();
  assert.equal(await input.count(), 0);
  assert.equal(
    await page.getByRole("region", { name: "Question from the room" }).count(),
    0,
  );
});
