import { withoutMeme } from "./meme.ts";
import { describeStep } from "./ends.ts";
import { describeRatings } from "./ratings.ts";
import { describeSpot } from "./spot.ts";
import { isRanked } from "./scoring.ts";
import { readAnswer } from "./text.ts";
import type { Answer, Question, Result } from "./types.ts";
import { isHidden, isWords } from "./words.ts";

export const maxAnswers = 6;
// What screens and reports call an answer without words.
export const letterOf = (index: number) => "ABCDEF"[index];

export const optionName = (q: Question, index: number) =>
  q.options[index]?.text || "Picture " + letterOf(index);
export const optionNames = (q: Question) =>
  q.options.map((_, i) => optionName(q, i));

// Use the actual choice names even if the result list has been sorted into
// the correct order. Letters alone would refer to the old positions.
export function answerText(q: Question, answer: Answer): string {
  if (typeof answer === "string") return answer;
  if (isWords(answer)) return answer.join(" + ");
  if (q.type === "spot") return describeSpot(answer);
  if (q.type === "ratings") return describeRatings(answer, optionNames(q));
  if (q.type === "ends")
    return answer
      .map((step, i) => optionName(q, i) + ": " + describeStep(step, q.ends))
      .join(" · ");
  return answer
    .map((i) => (q.type === "rating" ? String(i) : optionName(q, i)))
    .join(isRanked(q) ? " → " : " + ");
}

export function reportedAnswer(
  q: Question,
  answer: Answer,
  hidden?: Result["hidden"],
) {
  const mark = (text: string) =>
    text + (isHidden(text, hidden) ? " (hidden)" : "");
  return isWords(answer)
    ? answer.map(mark).join(" + ")
    : mark(answerText(q, answer));
}

// What may leave the host before the answer is out.
export function withoutAnswer({ accept: _, ...question }: Question): Question {
  return { ...withoutMeme(question), correct: [] };
}

export const maxSpellings = 10;

// The host's list without blank lines and without spellings that already count
// as the main answer or as each other.
export function otherSpellings({ correct, accept = [] }: Question) {
  const known = new Set([readAnswer(String(correct)), ""]);
  return accept
    .map((spelling) => spelling.trim())
    .filter((spelling) => {
      const key = readAnswer(spelling);
      const same = known.has(key);
      known.add(key);
      return !same;
    });
}
