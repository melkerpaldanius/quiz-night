import { answerText } from "./answers.ts";
import { isLastQuestion } from "./cards.ts";
import { isClosest, offBy } from "./closest.ts";
import { roomFavorites } from "./favorites.ts";
import { favorites, popularPoints } from "./popular.ts";
import { topRated } from "./ratings.ts";
import { fastestMs, worth } from "./scoring.ts";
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
  if (q.type === "open") return "Here is what you wrote!";
  if (q.type === "ends") return "Here is where you stand!";
  if (q.type === "rating") {
    const total = votes.reduce((sum, { answer }) => sum + Number(answer[0]), 0);
    return (total / votes.length).toFixed(1) + " out of 5";
  }
  const leaders =
    q.type === "ratings"
      ? topRated(q.options.length, votes)
      : q.type === "favorites"
        ? roomFavorites(q, votes)
        : favorites(votes);
  if (leaders.length > 1) return "It’s a tie!";
  // A long or missing text would not fit as a headline.
  const text = q.options[leaders[0]]?.text;
  return text && text.length < 38 ? text : "Votes are in!";
}

// How the whole room did on a scored question.
export function roomVerdict(answered: number, right: number, players: number) {
  if (!answered) return "No answers this time";
  if (right === players && players > 1) return "Everyone got it!";
  if (right === 0) return "That was a tough one!";
  return right + " of " + players + " got it right";
}

const inPoints = (n: number) => n.toLocaleString("en-US") + " points";
export const reward = (q: Question) => inPoints(popularPoints * worth(q));

// What is special about how a question gives points. Told before anyone votes.
export function voteRule(q: Question) {
  if (q.type === "popular")
    return {
      name: q.golden ? "Golden popular vote" : "Popular vote",
      rule: "Most votes wins " + reward(q),
    };
  if (isClosest(q))
    return {
      name: q.golden ? "Golden question, closest wins" : "Closest wins",
      rule: "The nearest guess wins " + reward(q),
    };
  if (q.golden) return { name: "Golden question", rule: "Worth twice as much" };
}

// What players should know before the first question.
export const secretRule = "The standings are secret until the podium.";
export function lobbyRules({ samePoints, speedMode, secret, untimed }: State) {
  const speed = untimed
    ? "No time limit. Same points for everyone."
    : samePoints
      ? "Same points for everyone. No need to rush."
      : speedMode === "wide"
        ? "Faster correct answers earn 1–1,000 points."
        : "Faster answers earn more points.";
  return secret ? [speed, secretRule] : [speed];
}

const distance = (off: string) => (off === "0" ? "Spot on!" : off + " off");

// Who was nearest, and by how much.
export function closestVerdict(q: Question, votes: Result[]) {
  const winners = votes.filter(({ points }) => points > 0);
  if (!winners.length) return "No guesses this time";
  const who =
    winners.length > 2
      ? winners.length + " players"
      : winners.map(({ name }) => name).join(" and ");
  const be = winners.length > 1 ? " were " : " was ";
  const off = offBy(String(q.correct), String(winners[0].answer));
  return who + be + (off === "0" ? "spot on!" : `closest · ${off} off`);
}

// What the shared screen says about a popular vote. Its key holds the winners.
export function popularHeadline(q: Question) {
  if (!q.correct.length)
    return { kicker: "Popular vote", title: "No votes this time" };
  const tied = q.correct.length > 1;
  return {
    kicker: tied
      ? "It’s a tie! · " + reward(q) + " each"
      : "Most votes · " + reward(q),
    title: answerText(q, q.correct),
  };
}

const countVotes = (n: number) => n + (n === 1 ? " vote" : " votes");

// How clear the win was.
export function popularCount(votes: Result[], players: number) {
  if (!votes.length) return "";
  const winners = favorites(votes).length;
  const winning = votes.filter((vote) => vote.points > 0).length;
  if (winners > 1) return countVotes(winning / winners) + " each";
  if (winning === players && players > 1) return "Everyone agreed!";
  return winning + " of " + countVotes(votes.length);
}

// What a player reads on their own phone.
export function playerVerdict(s: State, q: Question, mine?: Result) {
  if (mine && isClosest(q))
    return {
      kicker: distance(offBy(String(q.correct), String(mine.answer))),
      title: mine.points ? "Closest!" : "Not closest",
    };
  const popular = q.type === "popular";
  if (mine?.points)
    return popular
      ? { kicker: "You read the room!", title: "Most votes!" }
      : { kicker: praise(s, q, mine), title: "Correct!" };
  if (mine)
    return {
      kicker: "Keep going!",
      title: popular ? "Outvoted!" : "Not quite!",
    };
  return {
    kicker: isLastQuestion(s) ? "Round over" : "Next one’s yours",
    title: popular ? "No vote" : isClosest(q) ? "No guess" : "No answer",
  };
}
