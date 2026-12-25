import type { Question } from "./types.ts";

// Whoever is nearest wins. Everything here is exact, because two guesses can
// differ by less than a float can hold.

export const isClosest = (q: Question) => q.type === "number" && !!q.closest;

// Larger exponents would take an unreasonable amount of digits to compare, and
// no question at a quiz night has such an answer.
const maxExponent = 100;
export const isComparable = (text: string) =>
  Math.abs(Number(text.split(/e/i)[1] ?? 0)) <= maxExponent;

// Enough places for every digit of a comparable number of 180 characters.
const places = 300;

// The number without its decimals: its value times ten to the 300th.
function whole(text: string) {
  const [value, exponent = "0"] = text.trim().split(/e/i);
  const [before, after = ""] = value.replace(/^[+-]/, "").split(".");
  const size =
    BigInt(before + after) *
    10n ** BigInt(places + Number(exponent) - after.length);
  return value.startsWith("-") ? -size : size;
}

function distance(key: string, guess: string) {
  const difference = whole(key) - whole(guess);
  return difference < 0n ? -difference : difference;
}

// The guesses that are nearest to the key. Equally near ones all win.
export function nearest(key: string, guesses: string[]) {
  const distances = guesses.map((guess) => distance(key, guess));
  const least = distances.reduce((a, b) => (b < a ? b : a), distances[0]);
  return guesses.filter((_, i) => distances[i] === least);
}

// How far a guess was from the key, in words that fit on a phone.
export function offBy(key: string, guess: string) {
  const digits = String(distance(key, guess)).padStart(places + 1, "0");
  const text = (digits.slice(0, -places) + "." + digits.slice(-places)).replace(
    /\.?0+$/,
    "",
  );
  return text.length > 15 ? Number(text).toExponential(2) : text;
}
