import type { Answer, Question, Result } from "./types.ts";

// The rules of Between two ends. Players place things on a line between two
// extremes. An answer has one step from 0 to 10 for each thing, in the order of
// the question. These are no places of answers, so nothing may count them as
// votes.
export const lastStep = 10;
export const middle = lastStep / 2;
export const maxEnd = 60;

type Ends = Question["ends"];

const isStep = (n: unknown) =>
  Number.isInteger(n) && (n as number) >= 0 && (n as number) <= lastStep;

// Array.from fills the holes of a list, which every() would skip.
export const isPlacing = (a: unknown, count: number): a is number[] =>
  Array.isArray(a) &&
  a.length > 0 &&
  a.length === count &&
  Array.from(a).every(isStep);

// One decimal is enough for an average, and the side has to agree with it.
export function describeStep(step: number, [left, right]: Ends = ["", ""]) {
  const shown = Number(step.toFixed(1));
  const side =
    shown === middle
      ? "in the middle"
      : "towards " + (shown < middle ? left : right);
  return `${shown} of ${lastStep}, ${side}`;
}

export type Placement = {
  average: number;
  // How many players chose each step.
  counts: number[];
};

// Where the room put each thing, in the order of the question.
export function placements(
  things: number,
  votes: Pick<Result, "answer">[],
): Placement[] {
  if (!votes.length) return [];
  return Array.from({ length: things }, (_, thing) => {
    const steps = votes.map(({ answer }) => Number(answer[thing]));
    return {
      average: steps.reduce((sum, step) => sum + step, 0) / steps.length,
      counts: Array.from(
        { length: lastStep + 1 },
        (_, step) => steps.filter((other) => other === step).length,
      ),
    };
  });
}

// Marks on one step stand side by side, and so many rows fit above each other.
const abreast = 3;
const fittingRows = 3;

// A mark for everyone. `aside` counts marks from the middle of the step, and
// `height` goes from 0 on the line to 1 at the top. `most` is the largest number
// on one step of any thing, so that all piles compare.
export function pile(counts: number[], most: number) {
  const rows = Math.max(fittingRows, Math.ceil(most / abreast));
  return counts.flatMap((count, step) =>
    Array.from({ length: count }, (_, i) => {
      const row = Math.floor(i / abreast);
      const inRow = Math.min(abreast, count - row * abreast);
      return {
        step,
        aside: (i % abreast) - (inRow - 1) / 2,
        height: row / (rows - 1),
      };
    }),
  );
}

const inWords = new Intl.ListFormat("en-GB");

// What a line says to those who cannot see its marks.
export function describePlacement(
  { average, counts }: Placement,
  ends: Ends,
  mine?: number,
) {
  const marks = counts
    .map((count, step) => ({ count, step }))
    .filter(({ count }) => count)
    .map(({ count, step }, i) => {
      const noun = i ? "" : count === 1 ? " mark" : " marks";
      return `${count}${noun} at ${step}`;
    });
  const all = `Average ${describeStep(average, ends)}. ${inWords.format(marks)}.`;
  return mine === undefined ? all : `${all} Yours is at ${mine}.`;
}

// Where a tap is on a line of so many pixels. The grip stays inside the line, so
// the first and the last step lie half a grip from its ends.
export function stepAt(at: number, width: number, grip: number) {
  if (width <= grip) return middle;
  const step = Math.round(((at - grip / 2) / (width - grip)) * lastStep);
  return Math.min(lastStep, Math.max(0, step));
}

export function leftToPlace(steps: (number | undefined)[]) {
  const left = steps.filter((step) => step === undefined).length;
  return left ? left + " left to place" : "Everything has a place";
}

// The steps of one answer, as numbers.
export const ownSteps = (answer?: Answer): number[] =>
  answer ? [...answer].map(Number) : [];
