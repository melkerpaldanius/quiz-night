import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { kindNames } from "../src/quiz.ts";
import { awardsPoints, isLiveOnly, isScored } from "../src/scoring.ts";
import { kinds } from "../src/types.ts";
import { item } from "./question.ts";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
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
  for (const missing of ["Teams", "Double points", "Audience Q&A"])
    assert.match(ours(missing), /^No\b/, missing);
});
