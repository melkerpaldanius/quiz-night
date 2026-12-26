import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  assignmentTable,
  isOver,
  localFields,
  momentOf,
} from "../src/assignment.ts";
import { place } from "../src/scoring.ts";
import { standingsCsv } from "../src/standings.ts";

const sent = (...attempts: [name: string, score: number][]) =>
  attempts.map(([name, score]) => ({ name, score }));

test("the first attempt of a person counts, however well the next ones go", () => {
  const table = assignmentTable(
    sent(["Ari", 1000], ["Bo", 2000], ["Ari", 3000], ["Ari", 0]),
  );
  assert.deepEqual(table, [
    { name: "Bo", score: 2000, attempts: 1 },
    { name: "Ari", score: 1000, attempts: 3 },
  ]);
});

test("names that look the same are one person, as in a game", () => {
  const table = assignmentTable(
    sent(
      ["Åsa  Berg", 1000],
      ["åsa berg", 2000],
      ["\u200bÅSA BERG", 3000],
      ["A\u030asa Berg", 4000],
      ["Asa Berg", 500],
    ),
  );
  assert.deepEqual(table, [
    { name: "Åsa  Berg", score: 1000, attempts: 4 },
    { name: "Asa Berg", score: 500, attempts: 1 },
  ]);
});

test("equal points share a place, and who came first is listed first", () => {
  const table = assignmentTable(
    sent(["Cy", 1000], ["Ari", 2000], ["Bo", 1000], ["Di", 0]),
  );
  assert.deepEqual(
    table.map(({ name, score }) => [place(table, score), name]),
    [
      [1, "Ari"],
      [2, "Cy"],
      [2, "Bo"],
      [4, "Di"],
    ],
  );
});

test("a table holds everyone, from nobody to a hundred people", () => {
  for (const size of [0, 1, 8, 9, 20, 21, 100]) {
    const people = Array.from({ length: size }, (_, i) => "Player " + i);
    const table = assignmentTable(
      [...people, ...people].map((name, i) => ({ name, score: i * 1000 })),
    );
    assert.equal(table.length, size);
    assert.deepEqual(
      table.map(({ name }) => name),
      people.toReversed(),
    );
    assert.ok(table.every(({ attempts }) => attempts === 2));
  }
});

test("the file for a spreadsheet is the one that reports use", () => {
  const table = assignmentTable(sent(["=1+1", 1000], ["Bo", 1000]));
  assert.equal(
    standingsCsv(table),
    '\uFEFFPlace,Player,Points\r\n1,"\'=1+1",1000\r\n1,"Bo",1000\r\n',
  );
});

test("an assignment is open until its last date, and without one for good", () => {
  const until = Date.UTC(2027, 0, 1, 20);
  const minute = 60_000;
  assert.equal(isOver(until, until - minute), false, "the minute before");
  assert.equal(isOver(until, until - 1), false);
  assert.equal(isOver(until, until), true, "open until eight, so not at eight");
  assert.equal(isOver(until, until + minute), true, "the minute after");
  assert.equal(isOver(undefined, Number.MAX_SAFE_INTEGER), false);
});

function inZone(t: TestContext, zone: string) {
  const { TZ } = process.env;
  t.after(() => {
    if (TZ === undefined) delete process.env.TZ;
    else process.env.TZ = TZ;
  });
  process.env.TZ = zone;
}

test("the host's own clock and calendar name the moment", (t) => {
  for (const [zone, moment] of [
    ["Europe/Stockholm", Date.UTC(2026, 11, 31, 22, 59)],
    ["America/Los_Angeles", Date.UTC(2027, 0, 1, 7, 59)],
    ["Asia/Kolkata", Date.UTC(2026, 11, 31, 18, 29)],
  ] as const) {
    inZone(t, zone);
    assert.equal(momentOf("2026-12-31", "23:59"), moment, zone);
    assert.deepEqual(localFields(moment), {
      date: "2026-12-31",
      time: "23:59",
    });
  }
});

test("a time that the change to summer time skips becomes a real one", (t) => {
  inZone(t, "Europe/Stockholm");
  const moment = momentOf("2027-03-28", "02:30")!;
  assert.deepEqual(localFields(moment), { date: "2027-03-28", time: "03:30" });
  const early = momentOf("0987-01-02", "03:04")!;
  assert.deepEqual(localFields(early), { date: "0987-01-02", time: "03:04" });
});

test("half a date is no date, and never the wish to remove one", () => {
  for (const [date, time] of [
    ["", "23:59"],
    ["2026-12-31", ""],
    ["", ""],
    ["20266-12-31", "23:59"],
    ["2026-13-01", "10:00"],
  ])
    assert.equal(momentOf(date, time), undefined, date + " " + time);
});
