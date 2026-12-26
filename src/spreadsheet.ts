// Cells copied from a spreadsheet: a tab between cells, a line per row, and
// quotes around a cell that has line breaks or quotes of its own.
const cell = /"((?:[^"]|"")*)"(?=\t|\r?\n|$)|[^\t\r\n]*/y;

function rowsOf(source: string) {
  const rows: { cells: string[]; offset: boolean }[] = [];
  let next = true;
  let at = 0;
  for (;;) {
    cell.lastIndex = at;
    const [raw, quoted] = cell.exec(source)!;
    const text = quoted === undefined ? raw : quoted.replaceAll('""', '"');
    if (next) rows.push({ cells: [], offset: !raw.trim() });
    rows.at(-1)!.cells.push(text.replace(/\s*[\r\n]+\s*/g, " ").trim());
    at += raw.length;
    if (at >= source.length) return rows;
    next = source[at] !== "\t";
    // A line can end with one or two characters.
    at += source.startsWith("\r\n", at) ? 2 : 1;
  }
}

// A row is offset when nothing stands in its first column. A spreadsheet copies
// an empty cell without quotes, so a line that starts with "" is text.
export type Row = { number: number; cells: string[]; offset: boolean };

// The rows that hold something, with the numbers that the host sees. Text
// without a tab has no cells.
export function spreadsheetRows(source: string): Row[] {
  if (!source.includes("\t")) return [];
  return rowsOf(source)
    .map(({ cells, offset }, i) => {
      const last = cells.findLastIndex((text) => text);
      return { number: i + 1, cells: cells.slice(0, last + 1), offset };
    })
    .filter(({ cells }) => cells.length);
}
