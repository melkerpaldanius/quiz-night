// One decimal is easiest to read. Use two when one would make different
// averages look the same.
export function averageTexts(rows: { average: number }[]) {
  const different = new Set(rows.map(({ average }) => average)).size;
  const short = rows.map(({ average }) => average.toFixed(1));
  return new Set(short).size === different
    ? short
    : rows.map(({ average }) => average.toFixed(2));
}
