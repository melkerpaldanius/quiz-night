import { reportedAnswer, answerText, optionNames } from "./answers.ts";
import { roomOrder } from "./favorites.ts";
import { roomAverages } from "./ratings.ts";
import {
  awardsPoints,
  breakdown,
  fastestMs,
  formatTime,
  isNameless,
  isScored,
} from "./scoring.ts";
import type { Question, Report, Result } from "./types.ts";

// What the round came to, when there is more to say than who answered what.
function outcome(question: Question, results: Result[]) {
  if (question.type === "favorites")
    return {
      label: "The room’s order",
      answer: roomOrder(question, results),
    };
  if (question.type === "ratings")
    return {
      label: "The room’s averages",
      answer: roomAverages(optionNames(question), results),
    };
  return {
    label: question.type === "popular" ? "Most votes" : "Answer",
    // Only a popular vote without votes has points to give and no answer.
    answer:
      awardsPoints(question) && question.correct.length
        ? answerText(question, question.correct)
        : undefined,
  };
}

export function describeRound({
  question,
  results,
  participants,
  skipped,
}: Report["rounds"][number]) {
  if (skipped) return { summary: "Skipped by host", responses: [] };
  const scored = isScored(question);
  const fastest = scored ? fastestMs(results) : undefined;
  const stats = breakdown(question, results, participants ?? results.length);
  const summary = [
    results.length + (results.length === 1 ? " vote" : " votes"),
  ];
  if (question.golden) summary.unshift("Golden question");
  if (scored) summary.push(stats.correct + " correct", stats.wrong + " wrong");
  // Older reports have no attendance snapshot.
  if (participants !== undefined) summary.push(stats.skipped + " skipped");

  const responses = results.map(
    ({ name, answer, hidden, elapsedMs, points }) => {
      const player = isNameless(question) ? "Anonymous" : (name ?? "Anonymous");
      const parts = [player, reportedAnswer(question, answer, hidden)];
      if (awardsPoints(question)) parts.push(points + " pts");
      if (scored && elapsedMs !== undefined) parts.push(formatTime(elapsedMs));
      return {
        text: parts.join(" · "),
        fastest: fastest !== undefined && points > 0 && elapsedMs === fastest,
      };
    },
  );

  const { label, answer } = outcome(question, results);
  return { summary: summary.join(" · "), label, answer, responses };
}
