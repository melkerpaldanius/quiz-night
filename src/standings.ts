import { place } from "./scoring.ts";
import type { Rank } from "./types.ts";

function playerCell(name: string) {
  // CSV quotes alone do not prevent spreadsheets from evaluating a formula.
  const text = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(name) ? "'" + name : name;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function standingsCsv(ranks: Rank[]) {
  // The byte-order mark helps Excel detect UTF-8 player names.
  const rows = ["\uFEFFPlace,Player,Points"];
  for (const { name, score } of ranks)
    rows.push([place(ranks, score), playerCell(name), score].join(","));
  return rows.join("\r\n") + "\r\n";
}
