import { isRanked } from "./scoring.ts";
import type { Question, Result } from "./types.ts";
import { isWords } from "./words.ts";

// The rules for answers to choose from: what a host does with them in the
// editor, what a player taps and what the screens count. Everywhere an answer
// goes by its place in the question. For an order, `correct` lists all places
// from first to last.

type Choices = Pick<Question, "type" | "options" | "correct">;

export const markedChoices = ({ correct }: Pick<Question, "correct">) =>
  Array.isArray(correct) ? correct : [];

export function addChoice(q: Choices) {
  const { options, type } = q;
  const marked = markedChoices(q);
  return {
    options: [...options, { text: "" }],
    correct: type === "order" ? [...marked, options.length] : marked,
  };
}

// The answers after it move up one place, and their marks with them.
export function removeChoice(q: Choices, gone: number) {
  return {
    options: q.options.filter((_, i) => i !== gone),
    correct: markedChoices(q)
      .filter((i) => i !== gone)
      .map((i) => (i > gone ? i - 1 : i)),
  };
}

// Several right answers turn on and off. Otherwise the mark moves.
export function markChoice(q: Choices, choice: number) {
  if (q.type !== "multi") return { correct: [choice] };
  const marked = tapChoice(markedChoices(q), choice);
  return { correct: marked.sort((a, b) => a - b) };
}

// The answer that had the place gets the old one.
export function placeChoice(q: Choices, choice: number, place: number) {
  const correct = [...markedChoices(q)];
  correct[correct.indexOf(choice)] = correct[place];
  correct[place] = choice;
  return { correct };
}

export const tapChoice = (chosen: number[], tapped: number) =>
  chosen.includes(tapped)
    ? chosen.filter((i) => i !== tapped)
    : [...chosen, tapped];

// Whether a player can send what is chosen.
export const isComplete = (q: Question, chosen: number[]) =>
  isRanked(q) ? chosen.length === q.options.length : chosen.length > 0;

export const votesFor = (results: Pick<Result, "answer">[], choice: number) =>
  results.filter(
    ({ answer }) =>
      Array.isArray(answer) && !isWords(answer) && answer.includes(choice),
  ).length;

// The rows of the reveal. An order shows its first answer on top.
export function inRightOrder<T extends { index: number }>(
  q: Question,
  rows: T[],
) {
  if (q.type !== "order") return rows;
  const places = markedChoices(q);
  return rows.toSorted(
    (a, b) => places.indexOf(a.index) - places.indexOf(b.index),
  );
}
