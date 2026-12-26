import test from "node:test";
import assert from "node:assert/strict";
import { place } from "../src/scoring.ts";
import {
  crewOf,
  smallestTeam,
  teamNames,
  teamPoints,
  teamRoster,
  teamStandings,
  type Member,
} from "../src/teams.ts";
import type { Question, Report } from "../src/types.ts";
import { item } from "./question.ts";

type Round = Report["rounds"][number];

const [owls, foxes, bats] = teamNames;

// Players from the first question on, unless the number says otherwise.
const members = (teams: Record<string, (string | [string, number])[]>) =>
  Object.entries(teams).flatMap(([team, players]) =>
    players.map((player): Member => {
      const [name, since] = typeof player === "string" ? [player, 0] : player;
      return { name, team, since };
    }),
  );

const round = (
  points: Record<string, number>,
  question: Question = item(),
): Round => ({
  question,
  results: Object.entries(points).map(([name, points]) => ({
    name,
    answer: [0],
    points,
  })),
});
const skipped: Round = { question: item(), results: [], skipped: true };

const scores = (teams: ReturnType<typeof teamStandings>) =>
  teams.map(({ name, score }) => [name, score]);
const moves = (teams: ReturnType<typeof teamStandings>) =>
  Object.fromEntries(teams.map(({ name, movement }) => [name, movement]));

test("there are six teams with names of their own", () => {
  assert.equal(teamNames.length, 6);
  assert.equal(new Set(teamNames).size, 6);
});

test("a small team can win against a large one, because the average counts", () => {
  const players = members({ [owls]: ["Ari", "Bo", "Cy"], [foxes]: ["Di"] });
  const rounds = [round({ Ari: 1000, Bo: 500, Cy: 0, Di: 600 })];
  assert.deepEqual(teamStandings([owls, foxes], players, rounds), [
    { name: foxes, score: 600, members: ["Di"] },
    { name: owls, score: 500, members: ["Ari", "Bo", "Cy"] },
  ]);
});

test("before the first question every team with players stands at zero", () => {
  const players = members({ [foxes]: ["Di"], [owls]: ["Ari"] });
  assert.deepEqual(teamStandings([owls, foxes, bats], players, []), [
    { name: owls, score: 0, members: ["Ari"] },
    { name: foxes, score: 0, members: ["Di"] },
  ]);
});

test("level teams share a place, also when the average has no end", () => {
  const players = members({
    [owls]: ["Ari", "Bo", "Cy"],
    [foxes]: ["Di", "Ed", "Flo"],
    [bats]: ["Gus"],
  });
  // As decimals, the same points in one round or in two differ at the end.
  assert.notEqual(500 / 3 + 2000 / 3, 2500 / 3);
  const rounds = [
    round({ Ari: 500, Di: 0, Gus: 500 }),
    round({ Bo: 1000, Cy: 1000, Di: 500, Ed: 1000, Flo: 1000 }),
  ];
  const teams = teamStandings([owls, foxes, bats], players, rounds);
  assert.deepEqual(scores(teams), [
    [owls, 2500 / 3],
    [foxes, 2500 / 3],
    [bats, 500],
  ]);
  assert.deepEqual(
    teams.map(({ score }) => place(teams, score)),
    [1, 1, 3],
  );
});

test("teams stay level when one of them reached its score with a late player", () => {
  const players = members({
    [owls]: ["Ari", "Bo", ["Late", 1]],
    [foxes]: ["Di", "Ed", "Flo", "Gus", "Hal", "Ida"],
  });
  // 500/2 + 500/3 against 2500/6.
  assert.notEqual(500 / 2 + 500 / 3, 2500 / 6);
  const rounds = [
    round({ Ari: 500, Di: 1000, Ed: 1000 }),
    round({ Late: 500, Flo: 500 }),
  ];
  const teams = teamStandings([owls, foxes], players, rounds);
  assert.equal(teams[0].score, 2500 / 6);
  assert.equal(teams[1].score, 2500 / 6);
});

test("someone who comes late neither lowers nor raises what the team had", () => {
  const rounds = [
    round({ Ari: 1000, Bo: 1000, Di: 900 }),
    round({ Ari: 1000, Bo: 0, Late: 500, Di: 900 }),
  ];
  const late = members({
    [owls]: ["Ari", "Bo", ["Late", 1]],
    [foxes]: ["Di"],
  });
  assert.deepEqual(scores(teamStandings([owls, foxes], late, rounds)), [
    [foxes, 1800],
    [owls, 1500],
  ]);
  // Joined after the latest question, so nothing counts yet.
  const justNow = members({ [owls]: ["Ari", "Bo", ["Late", 2]] });
  assert.deepEqual(scores(teamStandings([owls], justNow, rounds.slice(0, 2))), [
    [owls, 1500],
  ]);
});

test("a player who is gone keeps counting, so that nobody gains by leaving", () => {
  const players = members({ [owls]: ["Ari", "Gone"], [foxes]: ["Di"] });
  const rounds = [
    round({ Ari: 1000, Gone: 1000, Di: 800 }),
    round({ Ari: 1000, Di: 800 }),
  ];
  assert.deepEqual(scores(teamStandings([owls, foxes], players, rounds)), [
    [foxes, 1600],
    [owls, 1500],
  ]);
});

test("without late players a team has the average of its members' totals", () => {
  for (const size of [1, 2, 8, 9, 20, 21, 100]) {
    const names = Array.from({ length: size }, (_, i) => "Player " + i);
    const rounds = Array.from({ length: 12 }, (_, r) =>
      round(
        Object.fromEntries(
          names.map((name, i) => [name, (i * 37 + r * 101) % 1001]),
        ),
      ),
    );
    const points = rounds.flatMap(({ results }) =>
      results.map(({ points }) => points),
    );
    const total = points.reduce((sum, points) => sum + points, 0);
    const [team] = teamStandings([owls], members({ [owls]: names }), rounds);
    assert.equal(team.score, total / size, String(size));
  }
});

test("a team without players is not in the standings and cannot win", () => {
  const players: Member[] = [
    ...members({ [foxes]: ["Di"] }),
    { name: "Undecided", since: 0 },
  ];
  const rounds = [round({ Undecided: 1000 })];
  assert.deepEqual(teamStandings([owls, foxes, bats], players, rounds), [
    { name: foxes, score: 0, members: ["Di"] },
  ]);
});

test("questions without points and skipped ones leave the teams where they were", () => {
  const players = members({ [owls]: ["Ari"], [foxes]: ["Di"] });
  const played = [round({ Ari: 500, Di: 900 }), round({ Ari: 900, Di: 0 })];
  const poll = round({ Ari: 0, Di: 0 }, item(4, "poll", []));
  const anonymous: Round = {
    question: item(4, "anonymous", []),
    results: [{ answer: [0], points: 0 }],
  };
  const expected = [
    [owls, 1400],
    [foxes, 900],
  ];
  for (const last of [poll, anonymous, skipped]) {
    const teams = teamStandings([owls, foxes], players, [...played, last]);
    assert.deepEqual(scores(teams), expected);
    assert.deepEqual(moves(teams), {
      [owls]: undefined,
      [foxes]: undefined,
    });
  }
});

test("a round moves teams up and down, but not in the first round", () => {
  const players = members({
    [owls]: ["Ari"],
    [foxes]: ["Di"],
    [bats]: ["Gus"],
  });
  const names = [owls, foxes, bats];
  const rounds = [
    round({ Ari: 500, Di: 900, Gus: 900 }),
    round({ Ari: 900, Di: 100, Gus: 0 }),
  ];
  const first = teamStandings(names, players, rounds.slice(0, 1));
  assert.ok(first.every((team) => !("movement" in team)));
  // From 3, 1 and 1 to 1, 2 and 3.
  assert.deepEqual(moves(teamStandings(names, players, rounds)), {
    [owls]: 2,
    [foxes]: -1,
    [bats]: -2,
  });
  // Neither a skipped question nor a poll gave anyone a place to move from.
  const poll = round({}, item(4, "poll", []));
  for (const before of [skipped, poll]) {
    const teams = teamStandings(names, players, [before, rounds[0]]);
    assert.ok(teams.every((team) => !("movement" in team)));
  }
});

test("a team that got its first player late has no place to move from", () => {
  const players = members({ [owls]: ["Ari"], [foxes]: [["Late", 1]] });
  const rounds = [round({ Ari: 500 }), round({ Ari: 0, Late: 1000 })];
  const teams = teamStandings([owls, foxes], players, rounds);
  assert.deepEqual(scores(teams), [
    [foxes, 1000],
    [owls, 500],
  ]);
  assert.deepEqual(moves(teams), { [owls]: -1, [foxes]: undefined });
});

test("the roster keeps the order of the teams and of joining, and has no scores", () => {
  const players: Member[] = [
    { name: "Di", team: foxes, since: 0 },
    { name: "Undecided", since: 0 },
    { name: "Ari", team: foxes, since: 0 },
  ];
  assert.deepEqual(teamRoster([owls, foxes], players), [
    { name: owls, score: 0, members: [] },
    { name: foxes, score: 0, members: ["Di", "Ari"] },
  ]);
});

test("the smallest team is the first one with the fewest players", () => {
  const teams = [owls, foxes, bats];
  assert.equal(smallestTeam(teams, []), owls);
  assert.equal(smallestTeam(teams, [{ team: owls }]), foxes);
  assert.equal(
    smallestTeam(teams, [{ team: owls }, { team: foxes }, {}, {}]),
    bats,
  );
  assert.equal(
    smallestTeam(
      teams,
      teams.map((team) => ({ team })),
    ),
    owls,
  );
});

test("players who did not choose spread evenly in groups of every size", () => {
  for (let teams = 2; teams <= teamNames.length; teams++) {
    const names = teamNames.slice(0, teams);
    const players: { team?: string }[] = [];
    for (let size = 1; size <= 100; size++) {
      players.push({ team: smallestTeam(names, players) });
      const sizes = names.map(
        (name) => players.filter(({ team }) => team === name).length,
      );
      assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
    }
  }
});

test("points are whole, unless that would make two teams look level", () => {
  const written = (...scores: number[]) => {
    const teams = scores.map((score, i) => ({
      name: "Team " + i,
      score,
      members: [],
    }));
    return scores.map((score) => teamPoints(score, teams, false));
  };
  assert.deepEqual(written(2000 / 3, 500, 0), ["667", "500", "0"]);
  assert.deepEqual(written(12345.5), ["12346"]);
  // Level teams share a place, so they may look the same.
  assert.deepEqual(written(2000 / 3, 2000 / 3, 1), ["667", "667", "1"]);
  // Only the two that are close need more, and just enough of it.
  assert.deepEqual(written(667, 2000 / 3, 100), ["667.0", "666.7", "100"]);
  assert.deepEqual(written(700.04, 700.01), ["700.04", "700.01"]);
  // The closest that teams of up to 100 players can be.
  const [first, second] = written(700 + 1 / 50, 700 + 1 / 50 - 1 / 2450);
  assert.notEqual(first, second);
  assert.equal(teamPoints(12345.6, []), (12346).toLocaleString());
});

test("the players of a team are named, or counted when they are many", () => {
  const names = ["Ari", "Bo", "Cleo", "Dani", "Ed"];
  const crew = (count: number) => crewOf(names.slice(0, count));
  assert.equal(crew(0), "");
  assert.equal(crew(1), "Ari");
  assert.equal(crew(2), "Ari and Bo");
  assert.equal(crew(3), "Ari, Bo and Cleo");
  assert.equal(crew(4), "Ari, Bo and 2 more");
  assert.equal(crew(5), "Ari, Bo and 3 more");
});
