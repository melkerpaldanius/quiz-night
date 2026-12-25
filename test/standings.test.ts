import test from "node:test";
import assert from "node:assert/strict";
import { standingsCsv } from "../src/standings.ts";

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
    "\t=2",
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
