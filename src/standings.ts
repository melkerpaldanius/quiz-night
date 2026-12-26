import { reportedAnswer } from "./answers.ts";
import { awardsPoints, isNameless, place } from "./scoring.ts";
import { seenAs } from "./text.ts";
import { teamOf } from "./teams.ts";
import type { Rank, Report, Team } from "./types.ts";

function textCell(value: string) {
  // CSV quotes alone do not prevent spreadsheets from evaluating a formula, and
  // one that splits at semicolons does not even see them. Leave a wink alone.
  const text = (
    /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(value) ? "'" + value : value
  ).replace(/(?<=[;\t\r\n])(?=[^\S\t\r\n]*[=+\-@＝＋－＠])(?!-\))/gu, "'");
  return '"' + text.replaceAll('"', '""') + '"';
}

export function standingsCsv(ranks: Rank[], teams?: Team[]) {
  // The byte-order mark helps Excel detect UTF-8 player names.
  const rows = ["\uFEFFPlace,Player,Points" + (teams ? ",Team" : "")];
  for (const { name, score } of ranks) {
    const cells = [place(ranks, score), textCell(name), score];
    if (teams) cells.push(textCell(teamOf(teams, name)?.name ?? ""));
    rows.push(cells.join(","));
  }
  return rows.join("\r\n") + "\r\n";
}

// The rows of one question. Anonymous votes were shuffled when they were saved.
// Sort them here as well, so that the file never depends on that.
function answerRows({ question, results }: Report["rounds"][number]) {
  const anonymous = isNameless(question);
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

type GameStanding = Pick<Report, "title" | "date" | "ranks">;
type CombinedRank = Rank & { games: number; scores: (number | null)[] };

export function combinedStandings(games: GameStanding[]) {
  const players = new Map<string, CombinedRank>();
  for (const [index, game] of games.entries()) {
    for (const { name, score } of game.ranks) {
      const key = seenAs(name);
      const player = players.get(key) ?? {
        name,
        score: 0,
        games: 0,
        scores: Array<number | null>(games.length).fill(null),
      };
      player.score += score;
      if (player.scores[index] === null) player.games++;
      player.scores[index] = (player.scores[index] ?? 0) + score;
      players.set(key, player);
    }
  }
  return [...players.values()].sort((a, b) => b.score - a.score);
}

export function combinedStandingsCsv(
  games: GameStanding[],
  ranks: CombinedRank[],
) {
  const columns = games.map(({ title, date }) =>
    textCell(title + " · " + date),
  );
  const rows = [
    ["\uFEFFPlace", "Player", ...columns, "Games", "Total"].join(","),
  ];
  for (const { name, score, games, scores } of ranks)
    rows.push(
      [place(ranks, score), textCell(name), ...scores, games, score].join(","),
    );
  return rows.join("\r\n") + "\r\n";
}
