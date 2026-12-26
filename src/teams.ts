import { awardsPoints, place } from "./scoring.ts";
import type { Report, Team } from "./types.ts";

// Players share a score with their team. Their own places stay as they are.

// Night animals. The host chooses how many of them play, in this order.
export const teamNames = [
  "Owls",
  "Foxes",
  "Bats",
  "Badgers",
  "Moths",
  "Hedgehogs",
];

// Zero is a game without teams.
export const validTeamCount = (count: unknown): count is number =>
  count === 0 ||
  (Number.isInteger(count) &&
    Number(count) >= 2 &&
    Number(count) <= teamNames.length);

export type Member = {
  name: string;
  // Missing while a player has not chosen yet.
  team?: string;
  // The first round that this player can take part in, counted from zero.
  since: number;
};
type Round = Report["rounds"][number];
// The points in one round by the name of the player.
type Earned = Map<string | undefined, number>;
type Share = { points: number; players: number };

// Every team with its players, also the empty ones. It tells nothing of scores.
export function teamRoster(names: string[], members: Member[]): Team[] {
  return names.map((name) => ({
    name,
    score: 0,
    members: members
      .filter(({ team }) => team === name)
      .map((member) => member.name),
  }));
}

export const teamOf = (teams: Team[] | undefined, player?: string) =>
  teams?.find(({ members }) => members.includes(player!));

const divisor = (a: bigint, b: bigint): bigint => (b ? divisor(b, a % b) : a);

// Adds up fractions. As decimals, 500/3 + 2000/3 is less than 2500/3, and that
// would part two teams that are level.
function sum(shares: Share[]) {
  let top = BigInt(0);
  let bottom = BigInt(1);
  for (const { points, players } of shares) {
    top = top * BigInt(players) + BigInt(points) * bottom;
    bottom *= BigInt(players);
    const common = divisor(bottom, top);
    top /= common;
    bottom /= common;
  }
  return Number(top) / Number(bottom);
}

// What a team earned in each round. Everyone who had joined by then counts, so
// that someone who comes late takes nothing away from the rounds before.
function sharesOf(team: Member[], earned: Earned[]): Share[] {
  return earned.flatMap((points, round) => {
    const counted = team.filter(({ since }) => since <= round);
    if (!counted.length) return [];
    const total = counted.reduce(
      (total, { name }) => total + (points.get(name) ?? 0),
      0,
    );
    return [{ points: total, players: counted.length }];
  });
}

const gavePoints = ({ question, skipped }: Round) =>
  !skipped && awardsPoints(question);

// The teams that have players, best first. After every round, a team gets the
// average of what its players earned in it. Always counted from the rounds, so
// that an approved answer changes the teams as well.
export function teamStandings(
  names: string[],
  members: Member[],
  rounds: Round[],
): Team[] {
  const teams = teamRoster(names, members)
    .filter((team) => team.members.length)
    .map((team) => ({
      team,
      players: members.filter((member) => member.team === team.name),
    }));
  const earned = rounds.map(
    ({ results }): Earned =>
      new Map(results.map(({ name, points }) => [name, points])),
  );
  const standings = (earned: Earned[]) =>
    teams
      .map(({ team, players }) => ({
        ...team,
        score: sum(sharesOf(players, earned)),
      }))
      .sort((a, b) => b.score - a.score);
  const after = standings(earned);
  const latest = rounds.at(-1);
  if (!latest || !gavePoints(latest)) return after;
  const before = standings(earned.slice(0, -1));
  const earlier = rounds.slice(0, -1);
  // Only someone who has been in a round has a place to move from.
  const hadPlace = (team: string) =>
    members.some(
      (member) =>
        member.team === team && earlier.slice(member.since).some(gavePoints),
    );
  return after.map((team) => {
    if (!hadPlace(team.name)) return team;
    const { score } = before.find(({ name }) => name === team.name)!;
    const movement = place(before, score) - place(after, team.score);
    return { ...team, movement };
  });
}

// Where someone goes who did not choose. The first one, if several are as small.
export function smallestTeam(names: string[], members: { team?: string }[]) {
  const size = (name: string) =>
    members.filter(({ team }) => team === name).length;
  return names.reduce((best, name) => (size(name) < size(best) ? name : best));
}

// How a team's average is written. Whole points, unless another team would then
// seem to have as many while it has a place of its own.
export function teamPoints(score: number, teams: Team[], useGrouping = true) {
  const seemsLevel = (digits: number) =>
    teams.some(
      (team) =>
        team.score !== score &&
        team.score.toFixed(digits) === score.toFixed(digits),
    );
  let digits = 0;
  while (digits < 6 && seemsLevel(digits)) digits++;
  return score.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping,
  });
}

// Who is in a team, in a few words however many they are.
export function crewOf(members: string[]) {
  if (members.length < 2) return members.join();
  const names = members.slice(0, members.length > 3 ? 2 : 3);
  const others = members.length - names.length;
  const last = others ? others + " more" : names.pop();
  return names.join(", ") + " and " + last;
}
