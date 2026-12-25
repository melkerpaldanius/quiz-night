import { isScored, points } from "./scoring.ts";
import type { Answer, Question } from "./types.ts";

// Practice has no clock, so each correct answer earns the full points.
const fullPoints = (q: Question, answer: Answer) => points(q, answer, 1);

export function practiceScore(questions: Question[], answers: Answer[]) {
  return answers.reduce(
    (sum, answer, i) => sum + fullPoints(questions[i], answer),
    0,
  );
}

// What the answer to one question earned, and how many scored questions in a
// row were correct up to there. Open questions neither add nor break a streak.
export function practiceFeedback(
  questions: Question[],
  answers: Answer[],
  index: number,
): { earned?: number; streak: number } {
  const q = questions[index];
  if (answers.length <= index || !isScored(q)) return { streak: 0 };
  const earned = fullPoints(q, answers[index]);
  let streak = 0;
  for (let i = index; i >= 0; i--) {
    if (!isScored(questions[i])) continue;
    if (!fullPoints(questions[i], answers[i])) break;
    streak++;
  }
  return { earned, streak };
}
