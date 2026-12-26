import { isClosest, isComparable } from "./closest.ts";
import { isPlacing } from "./ends.ts";
import { isRatings } from "./ratings.ts";
import { isArea, isInside, isSpot } from "./spot.ts";
import { readAnswer, readAs } from "./text.ts";
import type { Question, Answer, Result, Rank } from "./types.ts";
import { isWords, wordLimit, wordsOf } from "./words.ts";

// The host knows the answer. Opinions have none.
export function hasKey(q: Question) {
  return ![
    "poll",
    "anonymous",
    "popular",
    "favorites",
    "ends",
    "cloud",
    "open",
    "rating",
    "ratings",
    "title",
  ].includes(q.type);
}

// An answer that gives every option a place.
export function isRanked(q: Question) {
  return q.type === "order" || q.type === "favorites";
}

// Decided by comparing everyone's answers, once voting has closed.
export function isContest(q: Question) {
  return q.type === "popular" || isClosest(q);
}

// Graded against an answer key as soon as a player answers.
export function isScored(q: Question) {
  return hasKey(q) && !isContest(q);
}

export function awardsPoints(q: Question) {
  return isScored(q) || isContest(q);
}

// How many times its points a question counts, in every way to play.
export const worth = (q: Question) => (q.golden ? 2 : 1);

// Nobody may learn who gave which answer.
export function isNameless(q: Question) {
  return q.type === "anonymous" || (q.type === "open" && !q.named);
}

// Needs a room of players, so it cannot be answered alone.
export function isLiveOnly(q: Question) {
  return isNameless(q) || isContest(q);
}

// How long a typed answer can be.
export const answerLimit = (q: Question) => (q.type === "cloud" ? 40 : 180);

// The screens do not get hidden results, so they pass how many have answered.
export function breakdown(
  question: Question,
  results: Result[],
  participants: number,
  answered = results.length,
) {
  const correct = awardsPoints(question)
    ? results.filter((r) => r.points > 0).length
    : 0;
  return {
    correct,
    wrong: awardsPoints(question) ? results.length - correct : 0,
    skipped: Math.max(0, participants - answered),
  };
}

// The words of a cloud and how many players sent each, most common first.
export function wordCounts(results: Result[]) {
  const words = new Map<string, number>();
  for (const { answer } of results)
    for (const word of new Set(wordsOf(answer).map(readAs)))
      words.set(word, (words.get(word) ?? 0) + 1);
  return [...words].sort((a, b) => b[1] - a[1]);
}

export function validNumber(text: string) {
  return (
    text.length <= 180 &&
    /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text.trim())
  );
}

// What the form sends for a number that a player typed. A phone's keyboard may
// have only a comma, or type a longer minus. The server takes neither, so this
// belongs before sending and never in the rules below.
export function numberFromInput(text: string) {
  return text.trim().replace(",", ".").replace("−", "-");
}

// Older quiz files allowed base-prefixed integers as answer keys. Player
// input stays decimal, and BigInt avoids rounding a saved key to a float.
export function normalizeNumberKey(text: string): string {
  const key = text.trim();
  if (key.length <= 180 && /^0(?:x[0-9a-f]+|b[01]+|o[0-7]+)$/i.test(key))
    return BigInt(key).toString();
  return text;
}

// Compare a signed coefficient and power of ten without rounding to binary floats.
function decimal(text: string) {
  const [value, exponent = "0"] = text.trim().split(/e/i);
  const [whole, fraction = ""] = value.replace(/^[+-]/, "").split(".");
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return "0";
  const coefficient = digits.replace(/0+$/, "");
  const power =
    BigInt(exponent) +
    BigInt(digits.length - coefficient.length - fraction.length);
  return (value.startsWith("-") ? "-" : "") + coefficient + "e" + power;
}

export function valid(q: Question, a: unknown): a is Answer {
  if (q.type === "spot") return isSpot(a);
  if (q.type === "ends") return isPlacing(a, q.options.length);
  if (q.type === "ratings") return isRatings(a, q.options.length);
  // Each of several words follows the rule for a single one.
  if (Array.isArray(a) && wordLimit(q) > 1)
    return (
      a.length > 0 &&
      a.length <= wordLimit(q) &&
      a.every((word) => typeof word === "string" && valid(q, word))
    );
  if (["text", "number", "cloud", "open"].includes(q.type)) {
    if (typeof a !== "string" || !a.trim() || a.length > answerLimit(q))
      return false;
    if (q.type !== "number") return true;
    return validNumber(a) && (!isClosest(q) || isComparable(a));
  }
  if (!Array.isArray(a) || !a.length || !a.every(Number.isInteger))
    return false;
  if (q.type === "rating") return a.length === 1 && a[0] >= 1 && a[0] <= 5;
  if (
    new Set(a).size !== a.length ||
    a.some((i) => i < 0 || i >= q.options.length)
  )
    return false;
  if (isRanked(q)) return a.length === q.options.length;
  return q.type === "multi" || a.length === 1;
}

// A key looks like an answer, except that a circle is more than a position.
export const validKey = (q: Question) =>
  q.type === "spot" ? isArea(q.correct) : valid(q, q.correct);

export function points(
  q: Question,
  a: Answer,
  remainingFraction: number,
): number {
  if (!valid(q, a) || !isScored(q)) return 0;
  const key =
    q.type === "number" && typeof q.correct === "string"
      ? normalizeNumberKey(q.correct)
      : q.correct;
  let correct = false;
  if (q.type === "spot") correct = isInside(key, a);
  else if (typeof a === "string" && typeof key === "string") {
    if (q.type === "number")
      correct = validNumber(key) && decimal(a) === decimal(key);
    else {
      const typed = readAnswer(a);
      correct = [key, ...(q.accept ?? [])].some(
        (text) => readAnswer(text) === typed,
      );
    }
  } else if (
    Array.isArray(a) &&
    !isWords(a) &&
    Array.isArray(key) &&
    a.length === key.length
  ) {
    correct = a.every((choice, i) =>
      q.type === "multi" ? key.includes(choice) : choice === key[i],
    );
  }
  return correct
    ? worth(q) *
        Math.round(500 + 500 * Math.max(0, Math.min(1, remainingFraction)))
    : 0;
}

// Ranks are sorted by descending score. Equal scores share the same place.
export function place(ranks: Rank[], score: number) {
  return ranks.findIndex((r) => r.score === score) + 1;
}

export function fastestMs(results: Result[]) {
  let best: number | undefined;
  for (const result of results) {
    if (!result.points) continue;
    if (result.elapsedMs === undefined) return undefined;
    best =
      best === undefined ? result.elapsedMs : Math.min(best, result.elapsedMs);
  }
  return best;
}

export function formatTime(ms: number) {
  return (ms / 1000).toFixed(ms % 10 === 0 ? 2 : 3) + " s";
}
