import { wordCounts } from "./scoring.ts";
import { readAs } from "./text.ts";
import type { Question, Result } from "./types.ts";

// Where a player stood before a round.
export type Standing = {
  name: string;
  score: number;
  streak?: number;
  place?: number;
};

// The standings after a round. It always counts from the standings before it, so
// that a round can be counted again when a host approves an answer.
export function award(before: Standing[], points: number[], graded: boolean) {
  const prior = before
    .filter(({ place }) => place !== undefined)
    .sort((a, b) => b.score - a.score);
  const scores = before.map(({ score }, i) => score + points[i]);
  const after = before.map(({ streak, place: old }, i) => {
    const place = 1 + scores.filter((score) => score > scores[i]).length;
    // A streak counts correct answers. Agreeing with the room is not one.
    if (graded) streak = points[i] ? (streak ?? 0) + 1 : 0;
    return {
      score: scores[i],
      place,
      ...(streak !== undefined && { streak }),
      ...(old !== undefined && { movement: old - place }),
    };
  });
  const previousOrder = prior.length ? prior.map((p) => p.name) : undefined;
  return { after, previousOrder };
}

// The question as if its author had known the approved answers from the start.
export function withApproved(question: Question, approved: string[]): Question {
  if (!approved.length) return question;
  return { ...question, accept: [...(question.accept ?? []), ...approved] };
}

export type TypedAnswer = {
  word: string;
  count: number;
  verdict: "right" | "approved" | "wrong";
};

// What the players typed, most common first, and which of it a host can approve
// or take back.
export function typedAnswers(
  results: Result[],
  approved: string[] = [],
): TypedAnswer[] {
  const right = new Set(
    results.filter((r) => r.points > 0).map((r) => readAs(String(r.answer))),
  );
  return wordCounts(results).map(([word, count]) => ({
    word,
    count,
    verdict: approved.includes(word)
      ? "approved"
      : right.has(word)
        ? "right"
        : "wrong",
  }));
}
