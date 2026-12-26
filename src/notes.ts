export type Note = { text: string; name?: string };

// What a column of the shared screen has room for. src/notes.css sets the size
// of the letters and the lines after these numbers.
type Room = { lines: number; letters: number };
export const room = { lines: 15, letters: 26 };
export const largeRoom = { lines: 10, letters: 17 };
export const maxColumns = 3;

const wide =
  /[MW@%\p{Extended_Pictographic}\p{Regional_Indicator}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

// How far a word reaches, in ordinary letters. An emoji is one sign, however
// many code points it has.
function widthOf(word: string) {
  let width = 0;
  for (const { segment } of new Intl.Segmenter().segment(word))
    width += wide.test(segment) ? 1.75 : 1;
  return width;
}

// The height of a note, with one line for the space around it.
export function linesOf({ text, name }: Note, { letters } = room) {
  let lines = 1,
    used = 0;
  for (const word of text.split(/\s+/)) {
    const width = widthOf(word);
    if (used && used + 1 + width > letters) {
      lines++;
      used = 0;
    }
    used += width + (used ? 1 : 0);
    // A word that is longer than the line goes on in the next one.
    for (; used > letters; used -= letters) lines++;
  }
  return 1 + lines + (name ? 1 : 0);
}

// Fills one column after the other. A note that is too high gets its own.
function fill<T extends Note>(notes: T[], { lines, letters }: Room) {
  const columns: T[][] = [];
  let left = 0;
  for (const note of notes) {
    const height = linesOf(note, { lines, letters });
    if (height > left || !columns.length) {
      columns.push([]);
      left = lines;
    }
    columns.at(-1)!.push(note);
    left -= height;
  }
  return columns;
}

// The columns of a page that is not full, with the notes spread over them.
function spread<T extends Note>(notes: T[], { letters }: Room) {
  let lines = 1;
  while (fill(notes, { lines, letters }).length > maxColumns) lines++;
  return fill(notes, { lines, letters });
}

// Pages of columns of notes for the shared screen. Few notes get large letters.
export function notePages<T extends Note>(notes: T[]) {
  const large =
    fill(notes, largeRoom).length <= maxColumns &&
    notes.every((note) => linesOf(note, largeRoom) <= largeRoom.lines);
  const size = large ? largeRoom : room;
  const columns = fill(notes, size);
  const pages: T[][][] = [];
  for (let i = 0; i < columns.length; i += maxColumns)
    pages.push(spread(columns.slice(i, i + maxColumns).flat(), size));
  return { large, pages };
}
