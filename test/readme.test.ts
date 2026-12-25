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

const comparison = readme
  .split("## Compared with Kahoot! and Mentimeter")[1]
  .split("\n## ")[0];
const compared = comparison
  .split("\n")
  .filter((line) => line.startsWith("| "))
  .slice(2)
  .map((line) => line.split("|").map((cell) => cell.trim()))
  .map(([, feature, ours, ...others]) => ({
    feature,
    ours,
    others: others.slice(0, 2),
  }));

test("every claim about another product links to an official page", () => {
  assert.ok(compared.length > 10);
  for (const { feature, ours, others } of compared) {
    assert.ok(ours, feature);
    assert.equal(others.length, 2, feature);
    for (const cell of others) {
      if (cell === "Not verified") continue;
      const source = cell.match(/^\[[^\]]+\]\[([a-z-]+)\]$/)?.[1];
      assert.ok(source, `${feature}: "${cell}" has no source`);
      const url = readme.match(new RegExp(`^\\[${source}\\]: (\\S+)$`, "m"));
      assert.match(
        url?.[1] ?? "",
        /^https:\/\/((support|trust)\.)?kahoot\.com\/|^https:\/\/((www|help)\.)?mentimeter\.com\//,
        `${feature}: ${source}`,
      );
    }
  }
  assert.match(comparison, /Checked on \d{1,2} \w+ \d{4}/);
});

test("the comparison is honest about what Quiz Night lacks", () => {
  const ours = (feature: string) =>
    compared.find((row) => row.feature === feature)?.ours ?? "";
  // Each of these would need a change in the app before the README may say yes.
  for (const missing of [
    "Teams",
    "Double points",
    "Audience Q&A",
    "Video",
    "Presentation slides",
    "Own logo and background",
  ])
    assert.match(ours(missing), /^No\b/, missing);
});

const anchors = (text: string) =>
  [...text.matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
    heading
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, "")
      .replaceAll(" ", "-"),
  );

test("every link and picture in the README and the guide leads somewhere", () => {
  for (const page of ["README.md", "docs/guide.md"]) {
    const text = read(page);
    const targets = [...text.matchAll(/\]\(([^)\s]+)\)|src="([^"]+)"/g)]
      .map(([, link, src]) => link ?? src)
      .filter((target) => !target.startsWith("http"));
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
