import { averageTexts } from "./averages.ts";
import type { Result } from "./types.ts";

// The rules of Rate several things. An answer has one number for each thing, in
// the order of the question: 1 to 5, or 0 for something that the player left
// out. Those numbers are never places of options, as in other lists.

export const marks = [1, 2, 3, 4, 5];

export const isRatings = (answer: unknown, count: number) =>
  Array.isArray(answer) &&
  answer.length === count &&
  answer.every((mark) => mark === 0 || marks.includes(mark)) &&
  answer.some((mark) => mark > 0);

// The same number again takes the rating away.
export const rate = (given: number[], index: number, mark: number) =>
  given.with(index, given[index] === mark ? 0 : mark);

export type Rated = {
  // The thing, by its place in the question.
  index: number;
  // 0 when nobody rated it.
  average: number;
  votes: number;
};

type Votes = Pick<Result, "answer">[];

// Best first. Equal averages keep the order of the question, and things that
// nobody rated come last. Sums and numbers of votes are whole, so equal averages
// are exactly the same, however many players rated each thing.
export function combineRatings(count: number, results: Votes): Rated[] {
  return Array.from({ length: count }, (_, index) => {
    const given = results.map(({ answer }) => Number(answer[index]));
    const votes = given.filter((mark) => mark > 0).length;
    const sum = given.reduce((total, mark) => total + mark, 0);
    return { index, average: votes && sum / votes, votes };
  }).sort((a, b) => b.average - a.average);
}

// The things that lead, by their places in the question.
export function topRated(count: number, results: Votes) {
  const rated = combineRatings(count, results).filter(({ votes }) => votes);
  return rated
    .filter(({ average }) => average === rated[0].average)
    .map(({ index }) => index);
}

export const countVotes = (votes: number) =>
  votes ? votes + (votes === 1 ? " vote" : " votes") : "no votes";

// What one player gave, without what was left out.
export const describeRatings = (answer: number[], names: string[]) =>
  answer.flatMap((mark, i) => (mark ? names[i] + ": " + mark : [])).join(", ");

// The averages of the room in one line, for the report. One vote says it all.
export function roomAverages(names: string[], results: Votes) {
  if (results.length < 2) return undefined;
  const rated = combineRatings(names.length, results);
  const averages = averageTexts(rated);
  return rated
    .map(({ index, votes }, i) =>
      [
        names[index],
        votes && averages[i],
        votes < results.length && `(${countVotes(votes)})`,
      ]
        .filter(Boolean)
        .join(" "),
    )
    .join(" · ");
}
