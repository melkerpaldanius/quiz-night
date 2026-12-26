import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { PNG } from "pngjs";
import type { Quiz } from "../src/types.ts";
import { click, draft, evening, question } from "./evening.ts";
import { gif } from "./gif.ts";

// What happens to a photo on its way from a file to the shared screen.
let browser: Browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

// Red on the left. The right half is as opaque as the test asks for.
function png(width: number, height: number, alpha: number) {
  const image = new PNG({ width, height });
  for (let i = 0; i < image.data.length; i += 4) {
    const right = (i / 4) % width >= width / 2;
    image.data.set([200, right ? 90 : 20, 30, right ? alpha : 255], i);
  }
  return PNG.sync.write(image);
}

// The size of a photo and the alpha of a pixel to the left and to the right.
const inspect = (page: Page, src: string) =>
  page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    const { naturalWidth: width, naturalHeight: height } = image;
    [canvas.width, canvas.height] = [width, height];
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const alpha = (x: number) =>
      context.getImageData(x, Math.floor(height / 2), 1, 1).data[3];
    return { width, height, alphas: [alpha(0), alpha(width - 1)] };
  }, src);

const dataUrl = (type: string, bytes: Buffer) =>
  `data:image/${type};base64,` + bytes.toString("base64");

test("small GIFs keep moving, cut-outs stay see-through and the rest becomes a JPEG", async (t) => {
  const { saved: all, open } = await evening(t, browser, draft());
  const page = await open();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Edit quiz");
  // A phone takes much larger photos than a quiz needs.
  const phone = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [4032, 3024];
    canvas.getContext("2d")!.fillRect(0, 0, 4032, 1500);
    return canvas.toDataURL("image/jpeg").split(",")[1];
  });
  const choose = async (label: string, type: string, buffer: Buffer) => {
    const button = page.getByRole("button", { name: "Choose " + label });
    await page
      .getByLabel(label, { exact: true })
      .setInputFiles({ name: "photo", mimeType: "image/" + type, buffer });
    const image = button.locator("img");
    await image.waitFor();
    return image;
  };
  const moving = gif(2);
  await choose("Question photo", "gif", moving);
  await page.getByLabel("Show the photo step by step").check();
  await choose("Answer 1 photo", "png", png(300, 200, 0));
  await choose("Answer 2 photo", "jpeg", Buffer.from(phone, "base64"));
  assert.equal(await page.getByText(/Stands still/).count(), 0);
  await click(page, "Save quiz");
  await page.getByRole("heading", { name: "My quizzes" }).waitFor();
  const saved = async () => (await all()).find((q) => q.id === "a")!;
  const { questions } = await saved();
  const [{ image, options }] = questions;
  assert.equal(questions[0].stepPhoto, true);
  assert.equal(image, dataUrl("gif", moving), "byte for byte");
  const [cutout, photo] = options.map((option) => option.image!);
  assert.match(cutout, /^data:image\/(webp|png);/);
  assert.deepEqual(await inspect(page, cutout), {
    width: 300,
    height: 200,
    alphas: [255, 0],
  });
  assert.match(photo, /^data:image\/jpeg;/);
  assert.deepEqual(await inspect(page, photo), {
    width: 1200,
    height: 900,
    alphas: [255, 255],
  });
  await reimport(page);
  const copies = (await all()).filter((q) => q.title === "Draft");
  assert.equal(copies.length, 2);
  assert.deepEqual(copies[0].questions, copies[1].questions);
});

// Saves the selected quiz again from its own exported file.
async function reimport(page: Page) {
  const downloading = page.waitForEvent("download");
  await click(page, "Export");
  const file = readFileSync(await (await downloading).path());
  await click(page, "Import or paste");
  await page.getByLabel("Import quiz", { exact: true }).setInputFiles({
    name: "quiz.json",
    mimeType: "application/json",
    buffer: file,
  });
  await page.getByRole("button", { name: "1. Which one?" }).waitFor();
  await click(page, "Save quiz");
  await page.getByRole("heading", { name: "My quizzes" }).waitFor();
}

test("a large GIF stands still, and the editor says so until the photo is replaced", async (t) => {
  const { saved: all, open } = await evening(t, browser, draft());
  const page = await open();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Edit quiz");
  const input = page.getByLabel("Question photo", { exact: true });
  const choose = (buffer: Buffer, type = "gif") =>
    input.setInputFiles({ name: "photo", mimeType: "image/" + type, buffer });
  const notice = page.getByText("Stands still. GIFs over 1 MB do not move.");
  await choose(gif(2, { padding: 1024 * 1024 }));
  await notice.waitFor();
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  // A GIF with one frame has nothing to lose.
  await choose(gif(1, { padding: 1024 * 1024 }));
  await notice.waitFor({ state: "detached" });
  await choose(gif(2, { padding: 1024 * 1024 }));
  await notice.waitFor();
  // Another question takes the place on the screen, but not the message.
  await click(page, "Duplicate question");
  await choose(png(300, 200, 128), "png");
  await notice.waitFor({ state: "detached" });
  await page.getByRole("button", { name: /^1\. / }).click();
  await choose(gif(2, { padding: 1024 * 1024 }));
  await notice.waitFor();
  await click(page, "Delete question");
  await notice.waitFor({ state: "detached" });
  await choose(gif(2, { padding: 1024 * 1024 }));
  await notice.waitFor();
  await click(page, "Save quiz");
  await page.getByRole("heading", { name: "My quizzes" }).waitFor();
  const { image } = (await all()).find((q) => q.id === "a")!.questions[0];
  assert.match(image!, /^data:image\/jpeg;/);
});

test("a large cut-out is made to fit a quiz, and a file that is no photo is refused", async (t) => {
  const { open } = await evening(t, browser, draft());
  const page = await open();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Edit quiz");
  const input = page.getByLabel("Question photo", { exact: true });
  await input.setInputFiles({
    name: "cutout.png",
    mimeType: "image/png",
    buffer: png(2400, 1200, 128),
  });
  const image = page.getByRole("img", { name: "Question photo" });
  const { width, height, alphas } = await inspect(
    page,
    (await image.getAttribute("src"))!,
  );
  assert.deepEqual([width, height, alphas[0]], [1200, 600, 255]);
  assert.ok(alphas[1] > 100 && alphas[1] < 160);
  await input.setInputFiles({
    name: "moving.gif",
    mimeType: "image/gif",
    buffer: Buffer.concat([gif(2).subarray(0, 13), Buffer.from("no picture")]),
  });
  await page.getByRole("alert").waitFor();
  assert.equal(await image.count(), 1, "the old photo stays");
});

test("a GIF moves in a game, and stands still for those who want less motion", async (t) => {
  const image = dataUrl("gif", gif(2));
  const quiz = draft({
    questions: [
      question({
        image,
        options: [{ text: "This", image }, { text: "That" }],
        meme: { image, text: "Ha", motion: "pop" },
      }),
    ],
  });
  const { host, open } = await evening(t, browser, quiz);
  const { page, pin } = await host("Draft");
  const phone = await open("/?pin=" + pin);
  await phone.emulateMedia({ reducedMotion: "no-preference" });
  await phone.getByLabel("Nickname").fill("Ari");
  await click(phone, "Join game");
  await page.getByText("1 joined").waitFor();
  await click(page, "Start quiz");
  const sources = async (p: Page) => {
    await p.locator(".vote-tile img[src]").waitFor();
    await p.locator(".live-prompt img[src]").waitFor();
    return p
      .locator(".live img[src]")
      .evaluateAll((all) => all.map((img) => (img as HTMLImageElement).src));
  };
  for (const src of await sources(phone)) assert.equal(src, image);
  const still = await sources(page);
  assert.equal(still.length, 2);
  for (const src of still) assert.match(src, /^data:image\/png;/);
  // A phone that comes back gets addresses instead of the pictures themselves.
  await phone.emulateMedia({ reducedMotion: "reduce" });
  await phone.reload();
  for (const src of await sources(phone))
    assert.match(src, /^data:image\/png;/);
  await phone.locator("button.vote-tile").first().click();
  await click(page, "Reveal answers");
  const meme = page.locator(".meme[data-playing] img");
  await meme.waitFor({ state: "attached" });
  assert.match((await meme.getAttribute("src"))!, /^data:image\/png;/);
});

test("a meme with a cut-out has no box around it, and a photo keeps its frame", async (t) => {
  const { open } = await evening(
    t,
    browser,
    ...[0, 255].map((alpha) =>
      draft({
        id: "meme-" + alpha,
        title: "Meme " + alpha,
        questions: [
          question({
            meme: {
              image: dataUrl("png", png(40, 40, alpha)),
              text: "Ha",
              motion: "pop",
            },
          }),
        ],
      }),
    ),
  );
  const page = await open();
  for (const [title, background] of [
    ["Meme 0", "rgba(0, 0, 0, 0)"],
    ["Meme 255", "rgb(255, 255, 255)"],
  ]) {
    await page.locator(".pack").filter({ hasText: title }).click();
    await click(page, "Edit quiz");
    const image = page.locator(".meme[data-playing] img");
    await image.waitFor({ state: "attached" });
    assert.equal(
      await image.evaluate((el) => getComputedStyle(el).backgroundColor),
      background,
    );
    await click(page, "Cancel");
  }
});

test("a photo from a camera is accepted and stays sharp, also where WebP cannot be written", async (t) => {
  const { open } = await evening(t, browser, draft());
  const page = await open();
  // An iPhone gives a PNG when it is asked for a WebP.
  await page.addInitScript(() => {
    const write = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (type, quality) {
      return write.call(
        this,
        type === "image/webp" ? "image/png" : type,
        quality,
      );
    };
  });
  await page.reload();
  await page.locator(".pack").filter({ hasText: "Draft" }).click();
  await click(page, "Edit quiz");
  // Every pixel has a color of its own, so nothing compresses well.
  const noisy = (alpha: number) => {
    const image = new PNG({ width: 1600, height: 1200 });
    let seed = 1;
    for (let i = 0; i < image.data.length; i++) {
      seed = (seed * 48271) % 2147483647;
      image.data[i] = i % 4 === 3 ? alpha : seed % 256;
    }
    return PNG.sync.write(image);
  };
  const file = noisy(255);
  assert.ok(file.length > 4 * 1024 * 1024);
  const input = page.getByLabel("Question photo", { exact: true });
  const image = page.getByRole("img", { name: "Question photo" });
  const choose = async (buffer: Buffer) => {
    await input.setInputFiles({
      name: "photo.png",
      mimeType: "image/png",
      buffer,
    });
    await page.waitForFunction(
      (old) =>
        document.querySelector(".qe-photo img")?.getAttribute("src") !== old,
      (await image.count()) ? await image.getAttribute("src") : null,
    );
    return (await image.getAttribute("src"))!;
  };
  const photo = await choose(file);
  assert.match(photo, /^data:image\/jpeg;/);
  // Noise needs about two bits per pixel to look like itself.
  assert.ok(photo.length > (1200 * 900 * 2) / 8, "too much was thrown away");
  const cutout = await choose(noisy(120));
  assert.match(cutout, /^data:image\/png;/);
  assert.ok(cutout.length <= 2_000_000, "a quiz would not take it");
});

test("a cover is added in the editor, follows a copy and an export, and can be removed", async (t) => {
  const { saved, open } = await evening(t, browser, draft());
  const page = await open();
  const edit = async (button: string) => {
    await page.locator(".pack").filter({ hasText: "Draft" }).first().click();
    await click(page, button);
  };
  const save = async () => {
    await click(page, "Save quiz");
    await page.getByRole("heading", { name: "My quizzes" }).waitFor();
  };
  await edit("Edit quiz");
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  await page
    .getByLabel("Cover picture", { exact: true })
    .setInputFiles({ name: "cover", mimeType: "image/gif", buffer: gif(2) });
  await page.getByRole("button", { name: "Remove Cover picture" }).waitFor();
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 375);
  await save();
  const cover = dataUrl("gif", gif(2));
  assert.equal((await saved()).find(({ id }) => id === "a")!.image, cover);
  await page.locator(".cover img").waitFor();
  await edit("Duplicate quiz");
  await save();
  const covers = (await saved()).filter(({ image }) => image === cover);
  assert.equal(covers.length, 2);
  await edit("Edit quiz");
  // An imported quiz brings its own cover, also when it has none.
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByLabel("Import quiz").setInputFiles({
    name: "quiz.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(draft())),
  });
  await page
    .getByRole("button", { name: "Remove Cover picture" })
    .waitFor({ state: "detached" });
  await save();
  const left = (await saved()).filter(({ image }) => image === cover);
  assert.equal(left.length, 1);
});
