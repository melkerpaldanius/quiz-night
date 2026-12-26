import { caseFold } from "unicode-case-folding";

// A name as it looks on the leaderboard: without characters that nobody can see
// and with one space where the browser shows one. Empty when nothing is left.
export function seenAs(name: string) {
  return readAs(
    name
      // The braille blank has no property of its own that says so.
      .replace(/[\p{Default_Ignorable_Code_Point}\p{Cc}\u2800]/gu, (hidden) =>
        /\s/.test(hidden) ? " " : "",
      )
      .replace(/\s+/g, " "),
  );
}

// Cuts a name in two for a narrow row, where the first part gives way and the
// end stays, because "Player 11" and "Player 12" differ there. Emoji stay whole.
// Letters that join, or that run from right to left, cannot be taken apart.
export function nameParts(name: string): [string, string] {
  const joined = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}]/u;
  const letters = Array.from(
    new Intl.Segmenter().segment(name),
    ({ segment }) => segment,
  );
  if (letters.length <= 3 || joined.test(name)) return [name, ""];
  const keep = letters.length > 12 ? 3 : 1;
  return [letters.slice(0, -keep).join(""), letters.slice(-keep).join("")];
}

// Two texts are the same when people read them as the same: capitals, outer
// spaces, the style of quotes and dashes, and the Unicode spelling of a letter
// do not count. Phones change all of these while someone types. Accents do
// count, because "far" and "får" are different words.
function normalizeText(text: string) {
  return (
    text
      .normalize("NFC")
      .replace(/[‘’‚‛ʼ´`′]/g, "'")
      .replace(/[“”„‟«»″]/g, '"')
      // A phone turns two hyphens into one dash.
      .replace(/[-‐‑‒–—―−]+/g, "-")
  );
}
export const readAs = (text: string) =>
  normalizeText(text.trim().toLowerCase());

// Full case folding handles capitals such as SS for ß. Keep the decomposition
// canonical so that accents continue to count.
export const readAnswer = (text: string) =>
  normalizeText(caseFold(text.trim().normalize("NFD")));
