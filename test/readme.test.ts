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
