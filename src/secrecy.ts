import type { Rank, Result, State } from "./types.ts";

// What the screens get while the standings are secret. Leave the scores out
// here, because anyone can look at what a phone receives.

// The lobby and "4 / 12 answered" need the names. They stay in the order in
// which people joined, because a sorted list would tell the places.
export const namesOnly = (ranks: Rank[]): Rank[] =>
  ranks.map(({ name, animal }) => ({
    name,
    score: 0,
    ...(animal && { animal }),
  }));

// A streak counts the player's own correct answers and says nothing of others.
export const withoutTotal = ({ name, animal, streak }: Rank): Rank => ({
  name,
  score: 0,
  ...(animal && { animal }),
  ...(streak !== undefined && { streak }),
});

// The player's own result, and how the others answered. Without names, points
// and the order of arrival, nobody can add up the rounds of someone else.
export function ownResults(results: Result[], mine?: Result): Result[] {
  const others = results
    .filter((result) => result !== mine)
    .map(({ answer, points }) => ({ answer, points: points > 0 ? 1 : 0 }))
    .map((result) => [JSON.stringify(result), result] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, result]) => result);
  return mine ? [mine, ...others] : others;
}

// A player's version of a state that already has no totals in its ranks.
export function forPlayer(state: State, me: Rank, vote?: Result): State {
  if (!state.secret) return { ...state, me };
  const results = state.results && ownResults(state.results, vote);
  return { ...state, results, me: withoutTotal(me) };
}
