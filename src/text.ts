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
