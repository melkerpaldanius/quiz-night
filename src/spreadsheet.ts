// Cells copied from a spreadsheet: a tab between cells, a line per row, and
// quotes around a cell that has line breaks or quotes of its own.
const cell = /"((?:[^"]|"")*)"(?=\t|\r?\n|$)|[^\t\r\n]*/y;

function rowsOf(source: string) {
  const rows: string[][] = [[]];
  let at = 0;
  for (;;) {
    cell.lastIndex = at;
    const [raw, quoted] = cell.exec(source)!;
    const text = quoted === undefined ? raw : quoted.replaceAll('""', '"');
    rows.at(-1)!.push(text.replace(/\s*[\r\n]+\s*/g, " ").trim());
    at += raw.length;
    if (at >= source.length) return rows;
    if (source[at] !== "\t") rows.push([]);
    // A line can end with one or two characters.
    at += source.startsWith("\r\n", at) ? 2 : 1;
  }
}

export type Row = { number: number; cells: string[] };

// The filled rows with their numbers, or nothing when this is ordinary text.
// Only a spreadsheet has more than one cell in its first filled row.
export function spreadsheetRows(source: string): Row[] | undefined {
  if (!source.includes("\t")) return;
  const rows = rowsOf(source)
    .map((cells, i) => {
      const last = cells.findLastIndex((text) => text);
      return { number: i + 1, cells: cells.slice(0, last + 1) };
    })
    .filter(({ cells }) => cells.length);
  return rows[0]?.cells.filter((text) => text).length > 1 ? rows : undefined;
}
