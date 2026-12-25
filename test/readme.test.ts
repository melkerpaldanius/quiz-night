import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { kindNames } from "../src/quiz.ts";
import { awardsPoints, isLiveOnly, isScored } from "../src/scoring.ts";
import { starters } from "../src/starter.ts";
import { kinds } from "../src/types.ts";
import { item } from "./question.ts";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const readme = read("README.md");
const guide = read("docs/guide.md");
const { scripts } = JSON.parse(read("package.json"));
const rows = readme
  .split("## Question types")[1]
  .split("\n## ")[0]
  .split("\n")
  .filter((line) => line.startsWith("| "))
  .map((line) => line.split("|").map((cell) => cell.trim()))
  .map(([, name, description, points]) => ({ name, description, points }))
  .slice(2);

test("the README lists every question type by the name that the editor uses", () => {
  assert.deepEqual(
    rows.map(({ name }) => name).sort(),
    kinds.map((kind) => `**${kindNames[kind]}**`).sort(),
  );
  assert.ok(readme.includes(`${kinds.length} question types`));
});

test("the README gives each question type the points that the game awards", () => {
  for (const kind of kinds) {
    const row = rows.find(({ name }) => name === `**${kindNames[kind]}**`)!;
    const q = item(2, kind);
    const expected = isScored(q)
      ? "500–1,000"
      : awardsPoints(q)
        ? "1,000"
        : "None";
    assert.equal(row.points, expected, kind);
    assert.equal(/live games only/i.test(row.description), isLiveOnly(q), kind);
  }
});

const anchors = (text: string) =>
  [...text.matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
    heading
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, "")
      .replaceAll(" ", "-"),
  );

const targetsOf = (text: string) =>
  [...text.matchAll(/\]\(([^)\s]+)\)|src="([^"]+)"/g)]
    .map(([, link, src]) => link ?? src)
    .filter((target) => !target.startsWith("http"));

test("the mutation run copies every file that these tests look for", () => {
  // Stryker runs the unit tests in a copy without the ignored files.
  const { ignorePatterns } = JSON.parse(read("stryker.config.json"));
  for (const page of ["README.md", "docs/guide.md"])
    for (const target of [...targetsOf(read(page)), ""]) {
      const base = new URL(page, root);
      const path = new URL(target, base).pathname.slice(root.pathname.length);
      const ignored = ignorePatterns.find(
        (pattern: string) => path === pattern || path.startsWith(pattern + "/"),
      );
      assert.equal(ignored, undefined, `${page}: ${path}`);
    }
});

test("every link and picture in the README and the guide leads somewhere", () => {
  for (const page of ["README.md", "docs/guide.md"]) {
    const text = read(page);
    const targets = targetsOf(text);
    assert.ok(targets.length > 5, page);
    for (const target of targets) {
      const [path, anchor] = target.split("#");
      const file = path ? new URL(path, new URL(page, root)) : null;
      assert.ok(!file || existsSync(file), `${page}: ${target}`);
      if (!anchor) continue;
      const linked = file ? readFileSync(file, "utf8") : text;
      assert.ok(anchors(linked).includes(anchor), `${page}: ${target}`);
    }
  }
});

test("every npm command in the README and the guide exists", () => {
  for (const [, name] of (readme + guide).matchAll(/npm run ([a-z:]+)/g))
    assert.ok(scripts[name], name);
});

test("the guide explains every setting that the app reads", () => {
  const settings = guide.split("### Settings")[1]?.split("\n#")[0] ?? "";
  const code = readdirSync(new URL("src/", root))
    .filter((name) => name.endsWith(".ts"))
    .map((name) => read("src/" + name))
    .join("\n");
  const names = code.matchAll(/\benv\.(PORT|QUIZ_[A-Z_]+)/g);
  for (const name of new Set([...names].map(([, name]) => name)))
    assert.match(settings, new RegExp("^\\| `" + name + "` \\|", "m"), name);
});

test("the coverage command in the guide runs every unit test", () => {
  const files = (command = "") => command.match(/test\/[\w-]+\.test\.ts/g);
  assert.deepEqual(
    files(guide.match(/^node --experimental-test-coverage .+$/m)?.[0]),
    files(scripts["test:unit"]),
  );
});

test("the starter library in the README and the guide matches the app", () => {
  const total = starters.reduce((sum, quiz) => sum + quiz.questions.length, 0);
  assert.equal(starters.length, 7);
  assert.match(readme, new RegExp(`seven ready-made quizzes and ${total} `));
  assert.match(guide, new RegExp(`Seven quizzes include ${total} questions`));
  for (const { title, questions } of starters)
    assert.ok(guide.includes(`| ${title} | ${questions.length} |`), title);
});
