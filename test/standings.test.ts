import test from "node:test";
import assert from "node:assert/strict";
import {
  answersCsv,
  combinedStandings,
  combinedStandingsCsv,
  standingsCsv,
} from "../src/standings.ts";
import type { Answer, Report } from "../src/types.ts";
import { item } from "./question.ts";

const header = "\uFEFFPlace,Player,Points\r\n";

test("empty standings produce only the UTF-8 header", () => {
  assert.equal(standingsCsv([]), header);
});
test("standings preserve ties, source order and zero scores without exporting other fields", () => {
  const ranks = [
    { name: "Östen", score: 900, streak: 7 },
    { name: "Åsa", score: 900, movement: 2 },
    { name: "Zoë", score: 0 },
  ];
  const before = structuredClone(ranks);
  assert.equal(
    standingsCsv(ranks),
    header + '1,"Östen",900\r\n1,"Åsa",900\r\n3,"Zoë",0\r\n',
  );
  assert.deepEqual(ranks, before);
});
test("quotes, delimiters and embedded newlines stay inside a single player cell", () => {
  assert.equal(
    standingsCsv([{ name: 'Team "A", B;\nC', score: 40 }]),
    header + '1,"Team ""A"", B;\nC",40\r\n',
  );
});
test("spreadsheet formula prefixes are treated as text even after whitespace", () => {
  for (const name of [
    "=1+1",
    "+1",
    "-3",
    "@name",
    "  =1",
    "\rtext",
    "\ntext",
    "＋2",
    "＝1",
  ]) {
    assert.equal(
      standingsCsv([{ name, score: 0 }]),
      header + "1,\"'" + name + '",0\r\n',
      name,
    );
  }
});

test("a game with teams gets a column for them, and places stay those of the players", () => {
  const ranks = [
    { name: "Ari", score: 900 },
    { name: "Bo", score: 900 },
    { name: "Cy", score: 0 },
  ];
  const teams = [
    { name: "Foxes", score: 900, members: ["Bo"] },
    { name: "=Owls", score: 450, members: ["Cy", "Ari"] },
  ];
  assert.equal(
    standingsCsv(ranks, teams),
    "\uFEFFPlace,Player,Points,Team\r\n" +
      `1,"Ari",900,"'=Owls"\r\n1,"Bo",900,"Foxes"\r\n3,"Cy",0,"'=Owls"\r\n`,
  );
  // Nobody is without a team, but a file must not fail because of it.
  assert.match(standingsCsv(ranks, []), /\r\n1,"Ari",900,""\r\n/);
});

test("games with and without teams compare as before", () => {
  const ranks = [{ name: "Ari", score: 900 }];
  const teams = [{ name: "Owls", score: 900, members: ["Ari"] }];
  const plain = { title: "Friday", date: "2026-12-04", ranks };
  const teamed = { title: "Saturday", date: "2026-12-05", ranks, teams };
  const combined = combinedStandings([plain, teamed]);
  assert.deepEqual(combined, [
    { name: "Ari", score: 1800, games: 2, scores: [900, 900] },
  ]);
  assert.equal(
    combinedStandingsCsv([plain, teamed], combined),
    '\uFEFFPlace,Player,"Friday · 2026-12-04","Saturday · 2026-12-05",Games,Total\r\n' +
      '1,"Ari",900,900,2,1800\r\n',
  );
});

// Excel splits at semicolons in Swedish, Finnish and German, and does not see
// that the quotes belong to a cell which began after a comma.
test("a formula cannot hide behind another separator", () => {
  const cell = (name: string) =>
    standingsCsv([{ name, score: 0 }]).slice(header.length + 3, -5);
  for (const [name, safe] of [
    ["a;=1+1;", "a;'=1+1;"],
    ["a; +1", "a;' +1"],
    ["a\t@SUM(1)", "a\t'@SUM(1)"],
    ["a\n-1", "a\n'-1"],
    ["\t=2", "'\t'=2"],
    ["a;＝1;=2", "a;'＝1;'=2"],
    // Nothing to calculate here.
    ["Bo ;-)", "Bo ;-)"],
    ["a;b = c", "a;b = c"],
    ["5-3", "5-3"],
  ])
    assert.equal(cell(name), safe);
});

const answersHeader = "\uFEFFQuestion,Player,Answer,Points,Seconds\r\n";
const named = (
  name: string,
  answer: Answer,
  points = 0,
  elapsedMs?: number,
) => ({
  name,
  answer,
  points,
  ...(elapsedMs !== undefined && { elapsedMs }),
});
const lines = (rounds: Report["rounds"]) =>
  answersCsv(rounds).slice(answersHeader.length).split("\r\n").slice(0, -1);

test("every answer gets a row with its question, player, points and seconds", () => {
  const results = [
    named("Åsa", [0], 930, 2800),
    named("Bo", [1], 0, 12_345),
    named("Liv", [0], 500, 0),
  ];
  assert.equal(answersCsv([]), answersHeader);
  assert.deepEqual(lines([{ question: item(2), results, participants: 4 }]), [
    '"Pick one","Åsa","Option 0",930,2.8',
    '"Pick one","Bo","Option 1",0,12.345',
    '"Pick one","Liv","Option 0",500,0',
  ]);
});

test("open votes have no points, and an older report has no times", () => {
  const poll = item(2, "poll", []);
  const several = item(3, "multi", [0, 2]);
  assert.deepEqual(
    lines([
      { question: poll, results: [named("Bo", [1])] },
      { question: several, results: [named("Bo", [0, 2], 800)] },
      { question: item(0, "rating", []), results: [named("Bo", [4])] },
    ]),
    [
      '"Pick one","Bo","Option 1",,',
      '"Pick one","Bo","Option 0 + Option 2",800,',
      '"Pick one","Bo","4",,',
    ],
  );
});

test("an anonymous poll names nobody, not even by the order of its rows", () => {
  const question = item(3, "anonymous", []);
  const results = [2, 0, 1, 0].map((choice, i) =>
    named("P" + i, [choice], 9, i),
  );
  const expected = [0, 0, 1, 2].map(
    (choice) => `"Pick one","Anonymous","Option ${choice}",,`,
  );
  assert.deepEqual(lines([{ question, results }]), expected);
  assert.deepEqual(
    lines([{ question, results: results.toReversed() }]),
    expected,
  );
});

test("questions, names and answers cannot start a formula or break a row", () => {
  const question = { ...item(0, "text", "x"), prompt: '=SUM(1)\n"quoted"' };
  assert.deepEqual(
    lines([
      { question, results: [named("@Bo", "+1\r\n2", 0), named("Å", "a,b")] },
    ]).join("\r\n"),
    `"'=SUM(1)\n""quoted""","'@Bo","'+1\r\n2",0,\r\n"'=SUM(1)\n""quoted""","Å","a,b",0,`,
  );
});

test("combines names across games, preserves ties and distinguishes absence from zero", () => {
  const games = [
    {
      title: "First",
      date: "2026-01-01",
      ranks: [
        { name: "Åsa", score: 600 },
        { name: "Bo", score: 1000 },
      ],
    },
    {
      title: "=Second",
      date: "2026-01-02",
      ranks: [
        { name: "ÅSA", score: 400 },
        { name: "Cy", score: 0 },
      ],
    },
  ];
  const before = structuredClone(games);
  const rows = combinedStandings(games);
  assert.deepEqual(rows, [
    { name: "Åsa", score: 1000, games: 2, scores: [600, 400] },
    { name: "Bo", score: 1000, games: 1, scores: [1000, null] },
    { name: "Cy", score: 0, games: 1, scores: [null, 0] },
  ]);
  assert.equal(
    combinedStandingsCsv(games, rows),
    `\uFEFFPlace,Player,"First · 2026-01-01","'=Second · 2026-01-02",Games,Total\r\n` +
      '1,"Åsa",600,400,2,1000\r\n1,"Bo",1000,,1,1000\r\n3,"Cy",,0,1,0\r\n',
  );
  assert.deepEqual(games, before);
});
