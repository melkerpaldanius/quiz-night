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

// The rows that hold something, with the numbers that the host sees. Text
// without a tab has no cells.
export function spreadsheetRows(source: string): Row[] {
  if (!source.includes("\t")) return [];
  return rowsOf(source)
    .map((cells, i) => {
      const last = cells.findLastIndex((text) => text);
      return { number: i + 1, cells: cells.slice(0, last + 1) };
    })
    .filter(({ cells }) => cells.length);
}
