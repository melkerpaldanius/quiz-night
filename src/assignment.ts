import { seenAs } from "./text.ts";
import type { Rank } from "./types.ts";

export type Attempt = Pick<Rank, "name" | "score">;
export type Standing = Attempt & { attempts: number };
export type Assignment = {
  id: string;
  title: string;
  // Milliseconds since 1970. Without it, the assignment stays open.
  until?: number;
  closed: boolean;
  // Made by a version that kept no table, so answers can be missing from it.
  older: boolean;
  table: Standing[];
};

// One row per person, best first. Takes the attempts in the order they came in.
// The score is shown after each attempt, so only the first one can count.
export function assignmentTable(attempts: Attempt[]) {
  const people = new Map<string, Standing>();
  for (const { name, score } of attempts) {
    const key = seenAs(name);
    const person = people.get(key);
    if (person) person.attempts++;
    else people.set(key, { name, score, attempts: 1 });
  }
  return [...people.values()].sort((a, b) => b.score - a.score);
}

export const isOver = (until: number | undefined, now: number) =>
  until !== undefined && now >= until;

// What a date can hold. Leaves out NaN, which JSON would turn into nothing.
export const isMoment = (until: unknown): until is number =>
  Number.isInteger(until) && Math.abs(Number(until)) <= 8.64e15;

// The moment that a date and a time field mean on this device. Nothing when one
// of them is empty or impossible.
export function momentOf(date: string, time: string) {
  const moment = new Date(date + "T" + time).getTime();
  return Number.isNaN(moment) ? undefined : moment;
}

// In the words and the time zone of whoever reads it.
export const dateText = (moment: number) =>
  new Date(moment).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });

export function localFields(moment: number) {
  const at = new Date(moment);
  const digits = (n: number, length = 2) => String(n).padStart(length, "0");
  return {
    date: [
      digits(at.getFullYear(), 4),
      digits(at.getMonth() + 1),
      digits(at.getDate()),
    ].join("-"),
    time: digits(at.getHours()) + ":" + digits(at.getMinutes()),
  };
}
