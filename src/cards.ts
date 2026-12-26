import type { Question, State } from "./types.ts";

// A title card stands between the questions, for a new round or a break. It asks
// nothing, so it has no number, no points and no place in a report.
export const isCard = ({ type }: Question) => type === "title";
export const asked = (questions: Question[]) =>
  questions.filter((q) => !isCard(q));

// A quiz can hold nothing else while someone is writing it.
export const onlyCards = "Add a question to this quiz first.";

// How many cards there are up to and including this place.
export const cardsUpTo = (questions: Question[], index: number) =>
  questions.slice(0, index + 1).filter(isCard).length;

// What a host calls this part of the quiz, in the editor and in its messages.
export function nameAt(questions: Question[], index: number) {
  const cards = cardsUpTo(questions, index);
  return isCard(questions[index])
    ? "Title card " + cards
    : "Question " + (index + 1 - cards);
}

type Place = Pick<State, "index" | "cards" | "cardNext" | "total">;

// The number of the question on the screen. On a card, that of the one before.
export const questionNumber = ({
  index,
  cards = 0,
}: Pick<Place, "index" | "cards">) => index + 1 - cards;

export const isLastQuestion = (s: Omit<Place, "cardNext">) =>
  questionNumber(s) === s.total;

// The podium comes next.
export const isLastStep = (s: Place) => !s.cardNext && isLastQuestion(s);
