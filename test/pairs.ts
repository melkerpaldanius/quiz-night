// Chooses few rows that together hold every combination of two values, or of
// three where it matters. Two settings that break each other are then in at
// least one row. See test/settings.ts for the settings of a game.

type Factors = Record<string, readonly string[]>;
export type Row<F extends Factors> = { [Name in keyof F]: F[Name][number] };

export const everyRow = <F extends Factors>(factors: F) =>
  Object.entries(factors).reduce<Record<string, string>[]>(
    (rows, [name, values]) =>
      rows.flatMap((row) => values.map((value) => ({ ...row, [name]: value }))),
    [{}],
  ) as Row<F>[];

// Every way to take so many of the names, in their order.
export function groupsOf(names: string[], size: number): string[][] {
  if (!size) return [[]];
  return names.flatMap((name, i) =>
    groupsOf(names.slice(i + 1), size - 1).map((rest) => [name, ...rest]),
  );
}

type Texts = Record<string, string>;
// Whether these values can still be told apart in the row. One value can hide
// what another one does, such as a skipped question that nobody gets points for.
type Shows<R> = (row: R, group: string[]) => boolean;

// What a row holds, such as "teams=yes golden=no", one for each group.
const combinations = <R extends Texts>(
  row: R,
  groups: string[][],
  shows: Shows<R>,
) =>
  groups
    .filter((group) => shows(row, group))
    .map((group) => group.map((name) => `${name}=${row[name]}`).join(" "));

// Takes the row that adds most, again and again. The first one wins a tie, so
// the same rows and groups always give the same choice.
export function cover<R extends Texts>(
  rows: R[],
  groups: string[][],
  shows: Shows<R> = () => true,
): R[] {
  // Numbers are quicker to compare than texts, and there are many rows.
  const numbers = new Map<string, number>();
  const held = rows.map((row) =>
    combinations(row, groups, shows).map((text) => {
      if (!numbers.has(text)) numbers.set(text, numbers.size);
      return numbers.get(text)!;
    }),
  );
  const open = new Set(numbers.values());
  const chosen: R[] = [];
  while (open.size) {
    let best = 0;
    let most = 0;
    held.forEach((own, i) => {
      const adds = own.filter((number) => open.has(number)).length;
      if (adds > most) [best, most] = [i, adds];
    });
    for (const number of held[best]) open.delete(number);
    chosen.push(rows[best]);
  }
  return chosen;
}

// How many combinations the allowed rows can hold, and which are missing.
export function coverage<R extends Texts>(
  chosen: R[],
  allowed: R[],
  groups: string[][],
  shows: Shows<R> = () => true,
) {
  const all = (rows: R[]) =>
    new Set(rows.flatMap((row) => combinations(row, groups, shows)));
  const possible = all(allowed);
  const covered = all(chosen);
  const missing = [...possible].filter((text) => !covered.has(text));
  return { possible: possible.size, covered: covered.size, missing };
}
