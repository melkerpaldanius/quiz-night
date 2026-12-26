import { answerText } from "./answers.ts";
import type { Question, Result } from "./types.ts";

// Favorites in order have no answer key. Everyone's orders become one for the
// whole room.

export type Favorite = {
  // The option, by its place in the question.
  index: number;
  place: number;
  // Another option has the same place.
  shared: boolean;
  // The average place that the voters gave it. The lowest one comes first.
  average: number;
};

// Every vote places every option, so all votes weigh the same and the lowest
// sum of places wins. That is a Borda count, seen from the other end. Sums are
// whole numbers, so a tie is exact.
export function combineOrders(
  count: number,
  votes: Pick<Result, "answer">[],
): Favorite[] {
  if (!votes.length) return [];
  const sums = Array<number>(count).fill(0);
  for (const { answer } of votes)
    [...answer].forEach((index, i) => (sums[Number(index)] += i + 1));
  return sums
    .map((sum, index) => ({
      index,
      place: 1 + sums.filter((other) => other < sum).length,
      shared: sums.filter((other) => other === sum).length > 1,
      average: sum / votes.length,
    }))
    .sort((a, b) => a.place - b.place);
}

// One decimal is easiest to read. Use two when one would make options with
// different places look the same.
export function averageTexts(combined: Favorite[]) {
  const places = new Set(combined.map(({ place }) => place)).size;
  const short = combined.map(({ average }) => average.toFixed(1));
  return new Set(short).size === places
    ? short
    : combined.map(({ average }) => average.toFixed(2));
}

// The options that lead, by their places in the question.
export const roomFavorites = (q: Question, votes: Pick<Result, "answer">[]) =>
  combineOrders(q.options.length, votes)
    .filter(({ place }) => place === 1)
    .map(({ index }) => index);

// The order of the room in one line, for the report. One vote says it all.
export function roomOrder(q: Question, votes: Pick<Result, "answer">[]) {
  if (votes.length < 2) return undefined;
  return combineOrders(q.options.length, votes)
    .map(({ index, place }) => place + ". " + answerText(q, [index]))
    .join(" · ");
}
