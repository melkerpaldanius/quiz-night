import { readAs } from "./text.ts";
import type { Answer, Question, Result } from "./types.ts";

// The rules of a word cloud. A player sends all words at once, as one answer, so
// everything that counts players stays the same whatever the number of words.

export const maxWords = 3;

export const wordLimit = (q: Question) =>
  q.type === "cloud" ? (q.words ?? 1) : 1;

export const isWords = (answer: Answer): answer is string[] =>
  typeof answer === "object" && typeof answer[0] === "string";

// The words that a player sent. A choice has none.
export const wordsOf = (answer: Answer): string[] =>
  typeof answer === "string" ? [answer] : isWords(answer) ? answer : [];

export const hasWord = (answer: Answer, word: string) =>
  wordsOf(answer).some((other) => readAs(other) === readAs(word));

// The same word twice from one player counts once. One word alone is a plain
// text, as in every cloud and report from before there could be several.
export function eachOnce(answer: Answer): Answer {
  if (!isWords(answer)) return answer;
  const words = answer.filter((word, i) => !hasWord(answer.slice(0, i), word));
  return words.length > 1 ? words : words[0];
}

export const isHidden = (word: string, hidden: Result["hidden"]) =>
  Array.isArray(hidden) ? hidden.includes(readAs(word)) : !!hidden;

// What to save when a host hides a word. The player's other words stay.
export function hideWord({ answer, hidden }: Result, word: string) {
  if (!isWords(answer)) return true;
  const before = Array.isArray(hidden) ? hidden : [];
  return [...new Set([...before, readAs(word)])];
}

// What the screens get of an answer. Nothing says that a word is missing.
export function shownResult(result: Result): Result | undefined {
  const { hidden, ...rest } = result;
  if (!hidden) return result;
  const left = wordsOf(result.answer).filter((word) => !isHidden(word, hidden));
  return left.length ? { ...rest, answer: eachOnce(left) } : undefined;
}

export const cloudTask = (limit: number) =>
  limit > 1
    ? `Add up to ${limit} words to the word cloud`
    : "Add to the word cloud";

// Beside the words that a player has added but not sent.
export function wordsLeft(words: string[], limit: number) {
  const left = limit - words.length;
  if (!left) return "No words left. Submit to send them.";
  const count = left + (left === 1 ? " word" : " words") + " left";
  return words.length ? count + ", or submit now" : count;
}
