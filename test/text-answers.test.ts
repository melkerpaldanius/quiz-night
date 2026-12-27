import test from "node:test";
import assert from "node:assert/strict";
import { otherSpellings } from "../src/answers.ts";
import { typedAnswers } from "../src/award.ts";
import { points, wordCounts } from "../src/scoring.ts";
import { nameParts, readAs, seenAs } from "../src/text.ts";
import { item } from "./question.ts";

test("a different typed answer earns nothing", () => {
  const q = item(0, "text", "Stockholm");
  for (const wrong of ["Oslo", "Stockhol", "Stockholmm", "Stock holm", "S"])
    assert.equal(points(q, wrong, 1), 0, wrong);
  assert.equal(points(q, " STOCKHOLM ", 1), 1000);
});

test("a text key that looks like a number is compared as text", () => {
  const q = item(0, "text", "0x10");
  assert.equal(points(q, "0X10", 1), 1000);
  assert.equal(points(q, "16", 1), 0);
  const decimal = item(0, "text", "1.5");
  assert.equal(points(decimal, "1.5", 1), 1000);
  assert.equal(points(decimal, "1,5", 1), 0);
});

test("a typed answer counts in either Unicode spelling", () => {
  const composed = "Malmö".normalize("NFC");
  const decomposed = "Malmö".normalize("NFD");
  assert.equal(points(item(0, "text", decomposed), composed, 1), 1000);
  assert.equal(points(item(0, "text", composed), decomposed, 1), 1000);
});

test("case variants of a typed key and its accepted spellings earn the same points", () => {
  for (const [key, answer] of [
    ["Straße", "STRASSE"],
    ["STRASSE", "Straße"],
    ["Straẞe", "STRASSE"],
    ["ΟΣ", "οσ"],
  ]) {
    assert.equal(
      points(item(0, "text", key), answer, 1),
      1000,
      `${key} / ${answer}`,
    );
    const alternative = {
      ...item(0, "text", "a different key"),
      accept: [key],
    };
    assert.equal(points(alternative, answer, 1), 1000, `${key} / ${answer}`);
  }
  const q = { ...item(0, "text", "Straße"), accept: ["STRASSE", "får", "far"] };
  assert.deepEqual(otherSpellings(q), ["får", "far"]);
});

test("host groups keep a readable spelling and share the verdict across case variants", () => {
  const results = ["Straße", "STRASSE"].map((answer) => ({
    answer,
    points: 0,
  }));
  const group = { word: "straße", count: 2 };
  assert.deepEqual(typedAnswers(results), [{ ...group, verdict: "wrong" }]);
  assert.deepEqual(typedAnswers(results, ["STRASSE"]), [
    { ...group, verdict: "approved" },
  ]);
  results[1].points = 1000;
  assert.deepEqual(typedAnswers(results), [{ ...group, verdict: "right" }]);
});

test("a typed answer counts with an iPhone's apostrophe", () => {
  const q = item(0, "text", "McDonald's");
  assert.equal(points(q, "McDonald’s", 1), 1000);
});

test("quotes and dashes count in every style that phones and laptops type", () => {
  for (const [key, typed] of [
    ["rock 'n' roll", "Rock ‘n’ roll"],
    ['"Heroes"', "”heroes”"],
    ["„Heroes“", '"Heroes"'],
    ["Coca-Cola", "coca–cola"],
    ["wait -- what", "Wait — what"],
  ])
    for (const [a, b] of [
      [key, typed],
      [typed, key],
    ])
      assert.equal(points(item(0, "text", a), b, 1), 1000, b);
});

test("accents, missing punctuation and word breaks still make a different answer", () => {
  for (const [key, typed] of [
    ["Malmö", "Malmo"],
    ["får", "far"],
    ["İ", "i"],
    ["I", "ı"],
    ["McDonald's", "McDonalds"],
    ["Coca-Cola", "Coca Cola"],
    ["x²", "x2"],
  ])
    assert.equal(points(item(0, "text", key), typed, 1), 0, typed);
});

test("a word cloud counts the same word once, most common first", () => {
  const words = ["Kul", "Åka", " kul ", "Åka".normalize("NFD"), "KUL", "ny"];
  const results = words.map((answer) => ({ answer, points: 0 }));
  assert.deepEqual(wordCounts(results), [
    ["kul", 3],
    ["åka", 2],
    ["ny", 1],
  ]);
  assert.deepEqual(wordCounts([{ answer: [1], points: 0 }]), []);
});

test("the end of a long name stays whole, whatever it is written with", () => {
  for (const [name, parts] of [
    ["Bo", ["Bo", ""]],
    ["Pat", ["Pat", ""]],
    ["Player", ["Playe", "r"]],
    ["Player number 12", ["Player number", " 12"]],
    ["Sara 🇸🇪", ["Sara ", "🇸🇪"]],
    ["Hanna 👍🏽", ["Hanna ", "👍🏽"]],
    ["عبد الرحمن", ["عبد الرحمن", ""]],
    ["אברהם לוי", ["אברהם לוי", ""]],
  ] as [string, string[]][]) {
    const [start, end] = nameParts(name);
    assert.deepEqual([start, end], parts, name);
  }
  // Every cut of a name with only flags is between two of them.
  const flags = "🇸🇪🇫🇮🇳🇴🇩🇰🇮🇸";
  assert.deepEqual(nameParts(flags), ["🇸🇪🇫🇮🇳🇴🇩🇰", "🇮🇸"]);
});

test("a name is compared as it is seen", () => {
  for (const twin of [
    "Ann  B",
    "ann\u00a0b",
    "Ann\u200b B",
    "\u2060An\u00adn B",
  ])
    assert.equal(seenAs(twin), "ann b", JSON.stringify(twin));
  for (const blank of ["\u200b", "\u3164", "\u2800\u2800", " \u00ad "])
    assert.equal(seenAs(blank), "", JSON.stringify(blank));
  assert.notEqual(seenAs("Ann B"), seenAs("AnnB"));
  assert.notEqual(seenAs("Straße"), seenAs("STRASSE"));
  // A typed answer keeps its own rule.
  assert.notEqual(readAs("New  York"), readAs("New York"));
});
