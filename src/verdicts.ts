import { fastestMs } from "./scoring.ts";
import type { Question, Result, State } from "./types.ts";

// The words of the reveal. Kept apart from the screens so that each rule can
// be tested without a browser.

// Praise for a player's correct answer, the rarest feat first.
export function praise(s: State, q: Question, mine: Result) {
  const elapsed = mine.elapsedMs;
  if (elapsed !== undefined) {
    const correct = s.results!.filter((v) => v.points > 0);
    if (correct.length > 1 && elapsed === fastestMs(correct))
      return correct.filter((v) => v.elapsedMs === elapsed).length > 1
        ? "Joint fastest!"
        : "Fastest correct!";
    if (elapsed >= q.seconds * 900) return "Just in time!";
    if (elapsed <= Math.min(2500, q.seconds * 200)) return "Lightning fast!";
  }
  if ((s.me?.streak ?? 0) >= 3) return "On a roll!";
  return (s.me?.movement ?? 0) > 0 ? "Moving up!" : "Nicely played!";
}

// The headline for an open vote.
export function openHeadline(q: Question, votes: Result[]) {
  if (!votes.length) return "No votes this time";
  if (q.type === "cloud") return "Your words are in!";
  const choices = votes.map(({ answer }) => Number(answer[0]));
  if (q.type === "rating") {
    const total = choices.reduce((sum, stars) => sum + stars, 0);
    return (total / votes.length).toFixed(1) + " out of 5";
  }
  const counts = q.options.map(
    (_, i) => choices.filter((choice) => choice === i).length,
  );
  const leaders = q.options.filter((_, i) => counts[i] === Math.max(...counts));
  if (leaders.length > 1) return "It’s a tie!";
  // A long or missing text would not fit as a headline.
  const text = leaders[0]?.text;
  return text && text.length < 38 ? text : "Votes are in!";
}

// How the whole room did on a scored question.
export function roomVerdict(answered: number, right: number, players: number) {
  if (!answered) return "No answers this time";
  if (right === players && players > 1) return "Everyone got it!";
  if (right === 0) return "That was a tough one!";
  return right + " of " + players + " got it right";
}
