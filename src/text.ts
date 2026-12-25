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

// Two texts are the same when people read them as the same: capitals, outer
// spaces, the style of quotes and dashes, and the Unicode spelling of a letter
// do not count. Phones change all of these while someone types. Accents do
// count, because "far" and "får" are different words.
export function readAs(text: string) {
  return (
    text
      .trim()
      .toLowerCase()
      // After the lower case, which can leave a letter and its accent apart.
      .normalize("NFC")
      .replace(/[‘’‚‛ʼ´`′]/g, "'")
      .replace(/[“”„‟«»″]/g, '"')
      // A phone turns two hyphens into one dash.
      .replace(/[-‐‑‒–—―−]+/g, "-")
  );
}
