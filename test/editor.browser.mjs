import { build } from "esbuild";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { confirmDialog } from "./dialog.ts";

const compiled = await build({
  stdin: {
    contents: `
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {Editor} from './src/Editor.tsx';
 import {downloadFile} from './src/download.ts';
 import {quizFile} from './src/quiz.ts';
 const quiz={title:"",id:"one",music:false,theme:"#5436B8",questions:[]};
 createRoot(document.getElementById("editor")).render(<Editor quiz={quiz} generate={async(settings)=>{
   window.request=settings;
   return [
     {type:"single",prompt:"2 + 2?",options:[{text:"4"},{text:"5"}],correct:[0],seconds:20},
     {type:"text",prompt:"3 + 3?",options:[],correct:"6",seconds:20},
   ];
 }} onSave={async q=>downloadFile(q.title+".json",quizFile(q))} onCancel={()=>{}}/>)
 `,
    resolveDir: process.cwd(),
    loader: "tsx",
  },
  bundle: true,
  outdir: "dist",
  write: false,
});
async function checkPasteFormats(page, click, save) {
  const paste = page.getByLabel("Paste questions");
  const source = 'a\ta\t"\n* a\n"';
  const notice = page
    .getByRole("status")
    .filter({ hasText: "fits both formats" });
  await click("Paste quiz");
  await paste.fill(source);
  await click("Insert questions");
  await notice.waitFor();
  assert.equal(await paste.inputValue(), source);
  assert.equal(
    await page
      .getByRole("navigation", { name: "Questions" })
      .getByRole("button")
      .count(),
    1,
  );
  const text = page.getByRole("button", { name: "Insert as text" });
  assert.equal(
    await text.evaluate((button) => button === document.activeElement),
    true,
  );
  await page.keyboard.press("Enter");
  await paste.waitFor({ state: "hidden" });

  await click("Paste quiz");
  await paste.fill(source);
  await click("Insert questions");
  await click("Insert as spreadsheet");
  await paste.waitFor({ state: "hidden" });

  await click("Paste quiz");
  await paste.fill(source);
  await click("Insert questions");
  await paste.fill("Pick one?\t* One\tTwo");
  await notice.waitFor({ state: "hidden" });
  await click("Insert questions");
  await paste.waitFor({ state: "hidden" });

  const { questions } = await save();
  assert.deepEqual(
    questions
      .slice(1)
      .map(({ prompt, options, correct }) => [
        prompt,
        options.map(({ text }) => text),
        correct,
      ]),
    [
      ['a\ta\t"', ["a", '"'], [0]],
      ["a", ["a", "a"], [1]],
      ["Pick one?", ["One", "Two"], [0]],
    ],
  );
}

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(4000);
  page.on("pageerror", console.error);
  await page.setContent(
    '<style>*{box-sizing:border-box}.row{display:flex;flex-wrap:wrap}</style><div id="editor"></div>',
  );
  for (const output of compiled.outputFiles) {
    if (output.path.endsWith(".css"))
      await page.addStyleTag({ content: output.text });
    else await page.addScriptTag({ content: output.text });
  }
  const label = (s) => page.getByLabel(s, { exact: true });
  const click = (s) =>
    page.getByRole("button", { name: s, exact: true }).click();
  const save = async () => {
    const download = page.waitForEvent("download");
    await click("Save quiz");
    return JSON.parse(await readFile(await (await download).path(), "utf8"));
  };
  await label("Quiz title").fill("My Quiz");
  await click("Local AI");
  await label("Topic").fill("addition");
  await label("Source text").fill("Addition facts");
  await label("Language").fill("Swedish");
  await page.getByRole("combobox", { name: "Difficulty" }).selectOption("Easy");
  await label("Number of questions").fill("10");
  await label("Include typed answers").check();
  await click("Generate");
  await page.getByText(/2 of 10/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.request), {
    topic: "addition",
    source: "Addition facts",
    language: "Swedish",
    difficulty: "Easy",
    count: 10,
    text: true,
    boolean: false,
  });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
  assert.ok(
    await page.getByRole("button", { name: "Insert questions" }).isDisabled(),
  );
  await page.getByRole("checkbox", { name: /2 \+ 2/ }).check();
  await click("Insert questions");
  await click("Add answer");
  await label("Answer 3").fill("7");
  const photo = await page.screenshot();
  await label("Question photo").setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: photo,
  });
  await page.getByRole("img", { name: "Question photo" }).waitFor();
  for (const [i, eventType] of [
    [1, "paste"],
    [2, "drop"],
  ]) {
    await label("Choose Answer " + i + " photo").evaluate(
      (el, { eventType, png }) => {
        const dt = new DataTransfer();
        dt.items.add(
          new File(
            [Uint8Array.from(atob(png), (s) => s.charCodeAt(0))],
            "photo.png",
            { type: "image/png" },
          ),
        );
        const event =
          eventType === "paste"
            ? new ClipboardEvent("paste", { bubbles: true, clipboardData: dt })
            : new DragEvent("drop", { bubbles: true, dataTransfer: dt });
        el.dispatchEvent(event);
      },
      { eventType, png: photo.toString("base64") },
    );
    await page.getByRole("img", { name: "Answer " + i + " photo" }).waitFor();
  }
  const first = await save();
  assert.equal(first.questions.length, 1);
  assert.equal(first.questions[0].options.length, 3);
  assert.deepEqual(first.questions[0].correct, [0]);
  for (const item of [
    first.questions[0],
    ...first.questions[0].options.slice(0, 2),
  ])
    assert.match(item.image, /^data:image\/jpeg;base64,/);
  await label("Points").selectOption("wide");
  assert.equal((await save()).speedMode, "wide");
  await label("Quiz title").fill("Changed");
  const importQuiz = () =>
    label("Import quiz").setInputFiles({
      name: "quiz.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(first)),
    });
  const message = "Replace this draft with the imported quiz?";
  await confirmDialog(page, message, false, importQuiz);
  assert.equal(await label("Quiz title").inputValue(), "Changed");
  await confirmDialog(page, message, true, importQuiz);
  assert.equal(await label("Points").inputValue(), "speed");
  assert.deepEqual(await save(), first);
  await click("Copy quiz");
  const copy = await label("Quiz JSON").inputValue();
  assert.deepEqual(JSON.parse(copy), first);
  await click("Paste quiz");
  await label("Paste questions").fill(
    JSON.stringify({ ...first, title: "Pasted" }),
  );
  await confirmDialog(page, message, true, () => click("Insert questions"));
  assert.deepEqual(await save(), { ...first, title: "Pasted" });
  await label("Question type").selectOption("popular");
  await page.getByText(/most votes earns 1,000 points/i).waitFor();
  assert.equal(await page.getByLabel(/^Correct answer/).count(), 0);
  const popular = (await save()).questions[0];
  assert.deepEqual(popular, {
    ...first.questions[0],
    type: "popular",
    correct: [],
  });
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
  await checkPasteFormats(page, click, save);
  console.log(
    "Passed browser edit, generate (stub), photos via upload, paste and drop, export, re-import and paste format choice",
  );
} finally {
  await browser.close();
}
