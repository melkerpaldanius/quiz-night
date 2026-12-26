import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { click, draft, evening } from "./evening.ts";

// What a host sees of an assignment under Connect, and what people see before
// and after its last date. The rules are in test/assignments.test.ts.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

const right = [[0]];
const wrong = [[1]];

// Assigns the quiz on the screen of the host, as a host does.
async function assigned(page: Page, title = "Draft") {
  await page.locator(".pack").filter({ hasText: title }).click();
  await click(page, "Assign");
  const link = await page.locator(".network div").innerText();
  const { search, searchParams } = new URL(link);
  const card = page.getByRole("region", { name: title, exact: true });
  const setDate = async (date: string, time: string) => {
    await card.getByLabel("Last date").fill(date);
    await card.getByLabel("Time").fill(time);
    await card.getByRole("button", { name: "Save date" }).click();
  };
  const rows = async () =>
    (await card.locator("tbody tr").allInnerTexts()).map((row) =>
      row.split("\t").map((cell) => cell.trim().replace(/\s+/g, " ")),
    );
  return {
    card,
    path: "/" + search,
    id: searchParams.get("task")!,
    setDate,
    rows,
  };
}

const reply = async (phone: Page, name: string, choice = 0) => {
  await phone.getByLabel("Your name").fill(name);
  await phone.locator(".vote-tile").nth(choice).click();
};

test("a host sees who did best in one table, and keeps it for a spreadsheet", async (t) => {
  const { api, open } = await evening(t, browser, draft());
  const page = await open("/", 1280, 800);
  const { card, id, rows } = await assigned(page);
  await card.getByText("Nobody has answered yet.").waitFor();
  assert.equal(await card.getByRole("table").count(), 0);
  for (const [name, answers] of [
    ["Ari", wrong],
    ["Bo", right],
    ["ari", right],
    ["Cy", right],
  ] as const)
    await api("submit", { id, name, answers });
  const link = page.locator(".network div");
  const shared = await link.innerText();
  await click(page, "Refresh assignments");
  await card.getByText("3 people have answered.").waitFor();
  assert.deepEqual(await rows(), [
    ["1", "Bo", "1000"],
    ["1", "Cy", "1000"],
    ["3", "Ari 2 attempts", "0"],
  ]);
  await card.getByText(/first attempt counts/i).waitFor();
  assert.equal(await link.innerText(), shared, "the code to scan stays");
  const saved = page.waitForEvent("download");
  await card.getByRole("button", { name: "Download standings (CSV)" }).click();
  const file = await saved;
  assert.equal(file.suggestedFilename(), "quiz-night-assignment.csv");
  assert.equal(
    readFileSync(await file.path(), "utf8"),
    '\uFEFFPlace,Player,Points\r\n1,"Bo",1000\r\n1,"Cy",1000\r\n3,"Ari",0\r\n',
  );
});

test("a last date closes the page for everyone but the host, who can move it", async (t) => {
  const { api, open } = await evening(t, browser, draft());
  const page = await open("/", 1280, 800);
  const { card, path, id, setDate, rows } = await assigned(page);
  await card.getByText(/host’s computer has to be on/).waitFor();
  await api("submit", { id, name: "Ari", answers: right });
  await setDate("2100-01-01", "20:00");
  // Chrome puts a narrow space before PM.
  await card.getByText(/^Open until Jan 1, 2100, 8:00\sPM\./).waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement?.textContent),
    "Save date",
    "the keyboard keeps its place",
  );
  const phone = await open(path);
  await phone.getByText(/^Open until Jan 1, 2100, 8:00\sPM\.$/).waitFor();
  await reply(phone, "Bo");

  await setDate("2020-01-01", "20:00");
  await card.getByText(/^Closed since Jan 1, 2020, 8:00\sPM\./).waitFor();
  assert.deepEqual(await rows(), [["1", "Ari", "1000"]]);
  const closed = "Assignment closed. The last date has passed.";
  await click(phone, "Submit assignment");
  const alert = phone.getByRole("alert");
  await alert.waitFor();
  assert.equal(await alert.innerText(), closed);
  const late = await open(path);
  await late.getByRole("alert").waitFor();
  assert.equal(await late.getByRole("alert").innerText(), closed);

  // What Bo answered is still on the phone when the host changes their mind.
  await card.getByRole("button", { name: "Remove date" }).click();
  await card.getByText("No last date.").waitFor();
  await click(phone, "Submit assignment");
  await phone.getByText("1000 points").waitFor();
  await click(page, "Refresh assignments");
  await card.getByText("2 people have answered.").waitFor();
});

test("closing an assignment first says that its table goes with it", async (t) => {
  const { api, open } = await evening(t, browser, draft());
  const page = await open("/", 1280, 800);
  const { card, id } = await assigned(page);
  await api("submit", { id, name: "Ari", answers: right });
  for (const yes of [false, true]) {
    page.once("dialog", (dialog) => {
      assert.match(dialog.message(), /Close “Draft”\?.*table.*Reports/s);
      void (yes ? dialog.accept() : dialog.dismiss());
    });
    await card.getByRole("button", { name: "Close assignment" }).click();
    if (yes) await card.waitFor({ state: "detached" });
    assert.equal((await api("library")).tasks.length, yes ? 0 : 1);
  }
  await click(page, "Reports");
  await page.getByText("Ari · 1000 pts").waitFor();
});

test("a host's phone fits the longest names and an assignment from an earlier version", async (t) => {
  const title = "Unbelievablylongquiztitle".repeat(3);
  const { api, open } = await evening(t, browser, draft({ title }));
  const page = await open("/", 360, 740);
  const { card, id, setDate, rows } = await assigned(page, title);
  for (const name of ["W".repeat(30), "Åsa ".repeat(7)])
    await api("submit", { id, name, answers: right });
  await page.route("**/api/library", async (route) => {
    const response = await route.fetch();
    const library = await response.json();
    for (const task of library.tasks) task.older = true;
    await route.fulfill({ response, json: library });
  });
  await setDate("2100-01-01", "20:00");
  await card.getByText(/Earlier answers are only in Reports/).waitFor();
  assert.equal((await rows()).length, 2);
  const { width, broken, tooWide } = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    broken: [...document.querySelectorAll("tbody td")]
      .filter((cell) => {
        const text = document.createRange();
        text.selectNodeContents(cell);
        return text.getClientRects().length !== 1;
      })
      .map((cell) => cell.textContent),
    tooWide: [...document.querySelectorAll("main *")]
      .filter((el) => el.getBoundingClientRect().right > innerWidth)
      .map((el) => el.outerHTML.slice(0, 80)),
  }));
  assert.deepEqual(tooWide, []);
  assert.deepEqual(broken, [], "a number stays on one line");
  assert.equal(width, 360);
  for (const field of await card.locator("input, button").all()) {
    const { height } = (await field.boundingBox())!;
    assert.ok(height >= 44, (await field.innerText()) + " is " + height);
  }
});

test("a phone that cannot reach the host says so and keeps the answers", async (t) => {
  const { open } = await evening(t, browser, draft());
  const page = await open("/", 1280, 800);
  const { path } = await assigned(page);
  const phone = await open(path);
  await phone.route("**/api/submit", (route) => route.abort(), { times: 1 });
  await reply(phone, "Ari");
  await click(phone, "Submit assignment");
  await phone
    .getByText("Could not reach Quiz Night. Check your Wi-Fi and try again.")
    .waitFor();
  await click(phone, "Submit assignment");
  await phone.getByText("1000 points").waitFor();
});
