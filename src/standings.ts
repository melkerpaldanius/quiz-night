import { reportedAnswer } from "./answers.ts";
import { awardsPoints, place } from "./scoring.ts";
import type { Rank, Report } from "./types.ts";

function textCell(value: string) {
  // CSV quotes alone do not prevent spreadsheets from evaluating a formula, and
  // one that splits at semicolons does not even see them. Leave a wink alone.
  const text = (
    /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(value) ? "'" + value : value
  ).replace(/(?<=[;\t\r\n])(?=[^\S\t\r\n]*[=+\-@＝＋－＠])(?!-\))/gu, "'");
  return '"' + text.replaceAll('"', '""') + '"';
}

export function standingsCsv(ranks: Rank[]) {
  // The byte-order mark helps Excel detect UTF-8 player names.
  const rows = ["\uFEFFPlace,Player,Points"];
  for (const { name, score } of ranks)
    rows.push([place(ranks, score), textCell(name), score].join(","));
  return rows.join("\r\n") + "\r\n";
}

// The rows of one question. Anonymous votes were shuffled when they were saved.
// Sort them here as well, so that the file never depends on that.
function answerRows({ question, results }: Report["rounds"][number]) {
  const anonymous = question.type === "anonymous";
  const rows = results.map(({ name, answer, hidden, points, elapsedMs }) =>
    [
      textCell(question.prompt),
      textCell(anonymous ? "Anonymous" : (name ?? "Anonymous")),
      textCell(reportedAnswer(question, answer, hidden)),
      awardsPoints(question) ? points : "",
      // Older reports, open votes and games without speed points have no time.
      anonymous || elapsedMs === undefined ? "" : elapsedMs / 1000,
    ].join(","),
  );
  return anonymous ? rows.sort() : rows;
}

export function answersCsv(rounds: Report["rounds"]) {
  const header = "\uFEFFQuestion,Player,Answer,Points,Seconds";
  return [header, ...rounds.flatMap(answerRows)].join("\r\n") + "\r\n";
}
