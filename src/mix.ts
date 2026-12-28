import { isCard } from "./cards.ts";
import type { Question, Quiz } from "./types.ts";

// A whole number from 0 up to, but not including, max. Tests pass their own.
type Random = (max: number) => number;
const dice: Random = (max) => Math.floor(Math.random() * max);

// The caller has to name its source. Answers without names need one that nobody
// can predict, so there is no default to fall back on.
export function shuffle<T>(list: T[], random: Random): T[] {
  const mixed = [...list];
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
  }
  return mixed;
}

// Shows the answers in a new order. The key names answers by their place, so it
// has to follow them. `order[i]` is the old place of the answer now shown as i.
function rearrange(q: Question, order: number[]): Question {
  if (typeof q.correct === "string") return q;
  const correct = q.correct.map((i) => order.indexOf(i));
  return {
    ...q,
    options: order.map((i) => q.options[i]),
    // Only an ordering says something with the order of its key.
    correct: q.type === "order" ? correct : correct.sort((a, b) => a - b),
  };
}

function permutations(list: number[]): number[][] {
  if (list.length < 2) return [list];
  return list.flatMap((first) =>
    permutations(list.filter((i) => i !== first)).map((rest) => [
      first,
      ...rest,
    ]),
  );
}

const anyOrder = (q: Question, random: Random) =>
  rearrange(
    q,
    shuffle(
      q.options.map((_, i) => i),
      random,
    ),
  );

// Hosts type the answers in the right order. Pick one of the wrong orders, so
// that nobody scores by tapping from top to bottom.
export function mixOrdering(q: Question, random = dice): Question {
  // Favorites have no right order. Someone who does not care taps from top to
  // bottom too, and should not always help what the host typed first.
  if (q.type === "favorites") return anyOrder(q, random);
  if (q.type !== "order") return q;
  const right = q.correct.toString();
  const wrong = permutations(q.options.map((_, i) => i)).filter(
    (order) => order.toString() !== right,
  );
  return rearrange(q, wrong[random(wrong.length)]);
}

// True or false keeps its order. Typed answers and ratings have none.
export function mixAnswers(q: Question, random = dice): Question {
  if (q.type === "order") return mixOrdering(q, random);
  if (q.type === "boolean" || !q.options.length) return q;
  return anyOrder(q, random);
}

// A title card introduces the questions after it, so they stay behind it.
function mixRounds(questions: Question[], random: Random): Question[] {
  const rounds: Question[][] = [[]];
  for (const q of questions)
    if (isCard(q)) rounds.push([q], []);
    else rounds.at(-1)!.push(q);
  return rounds.flatMap((round) => shuffle(round, random));
}

export function mixQuiz(quiz: Quiz, random = dice): Quiz {
  const questions = mixRounds(quiz.questions, random);
  return { ...quiz, questions: questions.map((q) => mixAnswers(q, random)) };
}

// The copy that one game, assignment or practice uses from start to end.
export const mixOrderings = <T extends Quiz>(quiz: T, random = dice): T => ({
  ...quiz,
  questions: quiz.questions.map((q) => mixOrdering(q, random)),
});
