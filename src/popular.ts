import type { Answer, Result } from "./types.ts";

// A popular vote has no answer key. The room decides which answers win.
export const popularPoints = 1000;

// The options with the most votes. Options that tie for the lead all win.
export function favorites(results: Pick<Result, "answer">[]): number[] {
  const counts = new Map<number, number>();
  for (const { answer } of results) {
    const choice = Number(answer[0]);
    counts.set(choice, (counts.get(choice) ?? 0) + 1);
  }
  const most = Math.max(...counts.values());
  return [...counts.keys()]
    .filter((choice) => counts.get(choice) === most)
    .sort((a, b) => a - b);
}

// Speed does not count, so every vote for a winner earns the same.
export function popularScore(
  winners: number[],
  answer: Answer,
  reward = popularPoints,
) {
  return winners.includes(Number(answer[0])) ? reward : 0;
}
