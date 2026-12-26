import test from "node:test";
import assert from "node:assert/strict";
import { blank } from "../src/quiz.ts";
import { teamNames } from "../src/teams.ts";
import type { Question, State, Team } from "../src/types.ts";
import { item } from "./question.ts";
import { party, position, room, until } from "./room.ts";

// Teams in a running game. How a team's score comes about is in teams.test.ts.

const right = [0];
const wrong = [1];
const [owls, foxes, bats] = teamNames;
const samePoints = { quiz: { samePoints: true } };

type Party = ReturnType<typeof party>;
type Screen = { screen: { state?: State } };

const teamsOn = ({ screen }: Screen) => screen.state!.teams;
const membersOn = (screen: Screen) =>
  teamsOn(screen)?.map(({ name, members }) => [name, ...members]);
const scoresOn = (screen: Screen) =>
  teamsOn(screen)?.map(({ name, score }) => [name, score]);
const choose = (game: Party, phone: number, team: unknown) =>
  game.phones[phone].send("team", { pin: game.pin, team }).error;

// A game with teams in which some players have chosen. The rest have not.
function teamParty(
  setup: Parameters<typeof room>[1],
  questions: Question[],
  count: number,
  choices: Record<string, string | undefined>,
) {
  const names = Object.keys(choices);
  const game = party(room(questions, setup), ...names);
  assert.equal(game.control("teams", { count }).error, undefined);
  names.forEach((name, i) => {
    if (choices[name])
      assert.equal(choose(game, i, choices[name]), undefined, name);
  });
  return game;
}

function arrive(game: Party, body: object) {
  const phone = game.device();
  const reply = phone.send("join", { pin: game.pin, ...body });
  return { ...phone, reply };
}

test("a game without teams sends and saves nothing about them", async () => {
  const game = party(room([item(), item()]), "Ari", "Bo");
  assert.match(choose(game, 0, owls)!, /no teams/);
  await game.play(right, wrong);
  arrive(game, { name: "Late" });
  await until(() => game.state().ranks.length === 3);
  await game.play(right, wrong);
  game.next();
  for (const { screen } of [game.host, ...game.phones])
    assert.doesNotMatch(JSON.stringify(screen.events), /team/i);
  assert.doesNotMatch(JSON.stringify(game.reports), /team/i);
  assert.ok(!("teams" in game.reports[0]));
});

test("a host turns on two to six teams, and every screen lists them", () => {
  const game = party(room(), "Ari", "Bo");
  const cohost = game.device(true);
  cohost.send("resume", { pin: game.pin });
  for (const count of [2, 6, 3]) {
    assert.equal(game.control("teams", { count }).error, undefined);
    for (const screen of [game.host, cohost, ...game.phones])
      assert.deepEqual(
        teamsOn(screen),
        teamNames
          .slice(0, count)
          .map((name) => ({ name, score: 0, members: [] })),
      );
  }
  for (const count of [1, 7, -2, 2.5, "3", null, undefined, NaN])
    assert.match(
      game.control("teams", { count }).error ?? "",
      /2 to 6 teams/,
      String(count),
    );
  assert.equal(teamsOn(game.host)!.length, 3);
  assert.equal(game.control("teams", { count: 0 }).error, undefined);
  for (const screen of [game.host, cohost, ...game.phones])
    assert.equal(teamsOn(screen), undefined);
});

test("players choose their team in the lobby and may change their mind", async () => {
  const game = teamParty({}, [item()], 2, { Ari: foxes, Bo: owls, Cy: foxes });
  const all = [game.host, ...game.phones];
  const show = (...expected: string[][]) =>
    until(() =>
      all.every(
        (screen) =>
          JSON.stringify(membersOn(screen)) === JSON.stringify(expected),
      ),
    );
  await show([owls, "Bo"], [foxes, "Ari", "Cy"]);
  assert.equal(choose(game, 0, owls), undefined);
  // In the order in which they joined, not in which they chose.
  await show([owls, "Ari", "Bo"], [foxes, "Cy"]);
  for (const team of [bats, "", null, 0, undefined, "constructor", [owls]])
    assert.match(choose(game, 0, team)!, /Choose one of the teams/);
  await show([owls, "Ari", "Bo"], [foxes, "Cy"]);
});

test("only someone who plays along can choose a team", () => {
  const game = teamParty({}, [item()], 2, { Ari: undefined });
  const stranger = game.device();
  for (const device of [stranger, game.host])
    assert.match(
      device.send("team", { pin: game.pin, team: owls }).error ?? "",
      /Join the game first/,
    );
  assert.match(
    game.phones[0].send("team", { pin: "000000", team: owls }).error ?? "",
    /Join the game first/,
  );
  assert.deepEqual(membersOn(game.host), [[owls], [foxes]]);
});

test("with fewer teams, only the players of a team that is gone choose again", () => {
  const game = teamParty({}, [item()], 3, { Ari: owls, Bo: bats, Cy: foxes });
  game.control("teams", { count: 2 });
  assert.deepEqual(membersOn(game.host), [
    [owls, "Ari"],
    [foxes, "Cy"],
  ]);
  game.control("teams", { count: 3 });
  assert.deepEqual(membersOn(game.phones[1]), [
    [owls, "Ari"],
    [foxes, "Cy"],
    [bats],
  ]);
  game.control("teams", { count: 0 });
  game.control("teams", { count: 2 });
  assert.deepEqual(membersOn(game.host), [[owls], [foxes]]);
});

test("whoever has not chosen gets the smallest team at the start, and it stays that way", async () => {
  const game = teamParty({}, [item()], 3, {
    Ari: owls,
    Bo: undefined,
    Cy: owls,
    Di: undefined,
    Ed: undefined,
  });
  game.next();
  assert.equal(game.state().phase, "question");
  for (const screen of [game.host, ...game.phones])
    assert.deepEqual(membersOn(screen), [
      [owls, "Ari", "Cy"],
      [foxes, "Bo", "Ed"],
      [bats, "Di"],
    ]);
  assert.match(choose(game, 0, bats)!, /quiz has started/);
  assert.match(
    game.control("teams", { count: 2 }).error ?? "",
    /Choose this in the lobby/,
  );
  await until(() => membersOn(game.host)![2].length === 2);
});

test("teams are settled while the pictures of the first question load", () => {
  const photos = { present: (question: Question) => question, clear() {} };
  const game = teamParty({ photos }, [item()], 2, {
    Ari: foxes,
    Bo: undefined,
  });
  game.next();
  assert.equal(game.state().phase, "loading");
  assert.deepEqual(membersOn(game.phones[1]), [
    [owls, "Bo"],
    [foxes, "Ari"],
  ]);
  assert.match(choose(game, 1, foxes)!, /quiz has started/);
});

test("a start that fails leaves everyone free to choose", async () => {
  let broken = true;
  const photos = {
    present(question: Question) {
      if (broken) throw Error("missing");
      return question;
    },
    clear() {},
  };
  const game = teamParty({ photos }, [item()], 2, { Ari: owls, Bo: undefined });
  assert.match(game.control("next").error ?? "", /Cannot load/);
  assert.equal(game.state().phase, "lobby");
  const extra = arrive(game, { name: "Cy" });
  await until(() => game.state().ranks.length === 3);
  assert.deepEqual(membersOn(extra), [[owls, "Ari"], [foxes]]);
  assert.equal(choose(game, 1, owls), undefined);
  broken = false;
  game.next();
  assert.deepEqual(membersOn(game.host), [
    [owls, "Ari", "Bo"],
    [foxes, "Cy"],
  ]);
});

test("the smaller team wins with the better average, and players keep their own places", async () => {
  const game = teamParty(samePoints, [item(), item()], 3, {
    Ari: owls,
    Bo: owls,
    Cy: owls,
    Di: foxes,
  });
  await game.play(right, right, wrong, right);
  for (const screen of [game.host, ...game.phones])
    assert.deepEqual(teamsOn(screen), [
      { name: foxes, score: 1000, members: ["Di"] },
      { name: owls, score: 2000 / 3, members: ["Ari", "Bo", "Cy"] },
    ] satisfies Team[]);
  await game.play(right, right, wrong, undefined);
  assert.deepEqual(teamsOn(game.host), [
    { name: owls, score: 4000 / 3, movement: 1, members: ["Ari", "Bo", "Cy"] },
    { name: foxes, score: 1000, movement: -1, members: ["Di"] },
  ]);
  assert.deepEqual(
    game.state().ranks.map(({ name, score }) => [name, score]),
    [
      ["Ari", 2000],
      ["Bo", 2000],
      ["Di", 1000],
      ["Cy", 0],
    ],
  );
  assert.equal(game.phones[3].screen.state!.me!.score, 1000);
});

test("the arrows of the teams come and go with those of the players", async () => {
  const card = { ...blank("title"), prompt: "Round two" };
  const poll = item(4, "poll", []);
  const questions = [card, item(), item(), card, poll, item(), card];
  const game = teamParty(samePoints, questions, 2, { Ari: owls, Bo: foxes });
  // What a screen says about places that were won or lost.
  const arrows = ({ screen }: Screen) => {
    const { ranks, teams } = screen.state!;
    const moved = (list: object[]) => list.some((row) => "movement" in row);
    return [moved(ranks), moved(teams!)];
  };
  const everywhere = (shown: boolean) => {
    for (const screen of [game.host, ...game.phones])
      assert.deepEqual(arrows(screen), [shown, shown], game.state().phase);
  };
  game.next();
  assert.equal(game.state().phase, "card");
  everywhere(false);
  await game.play(right, wrong);
  everywhere(false);
  await game.play(wrong, right);
  everywhere(true);
  game.next();
  assert.equal(game.state().phase, "card");
  everywhere(false);
  game.next();
  await until(() => game.state().phase === "question");
  everywhere(false);
  arrive(game, { name: "Late" });
  await until(() => game.state().ranks.length === 3);
  everywhere(false);
  game.next();
  await until(() => game.state().phase === "results");
  everywhere(false);
  await game.play(right, wrong);
  everywhere(true);
  assert.equal(game.control("podium").error, undefined);
  assert.equal(game.state().phase, "finished");
  everywhere(true);
});

test("no team moves before the answer is out", async () => {
  const slow = { lockedMs: 60, spotlightMs: 0 };
  const setup = { ...samePoints, timings: slow };
  const game = teamParty(setup, [item(), item()], 2, { Ari: owls, Bo: foxes });
  await game.play(wrong, right);
  const before = [
    [foxes, 1000],
    [owls, 0],
  ];
  game.next();
  await until(() => game.state().phase === "question");
  game.phones[0].send("vote", { index: 1, answer: right });
  const late = arrive(game, { name: "Late" });
  await until(() => game.state().count === 1);
  game.next();
  assert.equal(game.state().phase, "locked");
  const again = arrive(game, { token: game.phones[0].token });
  for (const screen of [game.host, ...game.phones, late, again]) {
    assert.equal(screen.screen.state!.phase, "locked");
    assert.deepEqual(scoresOn(screen), before);
  }
  await until(() => game.state().phase === "results");
  assert.equal(
    teamsOn(game.host)!.find((t) => t.name === owls)!.score > 0,
    true,
  );
});

test("someone who joins late is in the smallest team at once and counts from then on", async () => {
  const game = teamParty(samePoints, [item(), item(), item()], 2, {
    Ari: owls,
    Bo: owls,
    Cy: foxes,
  });
  await game.play(right, right, wrong);
  const late = arrive(game, { name: "Late" });
  assert.equal(late.reply.error, undefined);
  assert.deepEqual(membersOn(late), [
    [owls, "Ari", "Bo"],
    [foxes, "Cy", "Late"],
  ]);
  await until(() => membersOn(game.phones[0])![1].length === 3);
  assert.match(
    late.send("team", { pin: game.pin, team: owls }).error ?? "",
    /quiz has started/,
  );
  game.next();
  await until(() => game.state().phase === "question");
  late.send("vote", { index: 1, answer: right });
  // This one can still answer the open question, but does not.
  arrive(game, { name: "Later" });
  game.next();
  await until(() => game.state().phase === "results");
  // Cy had 0 alone, then 1000 for three players at most.
  assert.deepEqual(scoresOn(game.host), [
    [owls, 1000],
    [foxes, 500],
  ]);
  assert.deepEqual(membersOn(game.host), [
    [owls, "Ari", "Bo", "Later"],
    [foxes, "Cy", "Late"],
  ]);
});

test("a phone that comes back finds its team again, and nobody gains by leaving", async () => {
  const joinKey = "a".repeat(32);
  const game = teamParty(samePoints, [item(), item()], 2, {
    Ari: foxes,
    Bo: foxes,
    Cy: owls,
  });
  const keyed = arrive(game, { name: "Di", joinKey });
  keyed.send("team", { pin: game.pin, team: owls });
  keyed.drop();
  const back = arrive(game, { name: "Di", joinKey });
  assert.deepEqual(membersOn(back)![0], [owls, "Cy", "Di"]);
  await game.play(right, right, wrong);
  game.phones[1].drop();
  await game.play(right, undefined, wrong);
  const expected = [
    [foxes, 1500],
    [owls, 0],
  ];
  assert.deepEqual(scoresOn(game.host), expected);
  const again = arrive(game, { token: game.phones[1].token });
  assert.deepEqual(scoresOn(again), expected);
  assert.deepEqual(membersOn(again)![0], [foxes, "Ari", "Bo"]);
});

test("a removed player leaves the team, and a new game starts without teams", async () => {
  const game = teamParty({}, [item()], 2, { Ari: owls, Bo: owls });
  await until(() => membersOn(game.host)![0].length === 3);
  assert.equal(game.control("remove", { name: "Bo" }).error, undefined);
  assert.deepEqual(membersOn(game.host), [[owls, "Ari"], [foxes]]);
  assert.equal(game.control("end").error, undefined);
  game.host.send("start", { id: "rules" });
  assert.equal(teamsOn(game.host), undefined);
});

const typed: Question = {
  type: "text",
  prompt: "Who wrote the ninth symphony?",
  options: [],
  correct: "Beethoven",
  seconds: 20,
};

test("an approved answer counts for the team as well, and undoing leaves no trace", async () => {
  const game = teamParty(samePoints, [item(), typed], 2, {
    Ari: owls,
    Bo: owls,
    Cy: foxes,
  });
  await game.play(right, wrong, right);
  await game.play("van Beethoven", "Beethoven", "Mozart");
  const before = structuredClone(teamsOn(game.host));
  assert.deepEqual(scoresOn(game.host), [
    [owls, 1000],
    [foxes, 1000],
  ]);
  const answer = "van beethoven";
  game.control("approve", { answer, approved: true });
  for (const screen of [game.host, ...game.phones])
    assert.deepEqual(scoresOn(screen), [
      [owls, 1500],
      [foxes, 1000],
    ]);
  game.control("approve", { answer, approved: false });
  assert.deepEqual(teamsOn(game.host), before);
  game.control("approve", { answer, approved: true });
  game.next();
  assert.equal(game.reports[0].teams![0].score, 1500);
});

test("secret standings hide the teams' scores from every screen until the podium", async () => {
  const quiz = { secret: true, samePoints: true };
  const game = teamParty({ quiz }, [item(), typed], 3, {
    Ari: owls,
    Bo: foxes,
    Cy: foxes,
  });
  const cohost = game.device(true);
  cohost.send("resume", { pin: game.pin });
  await game.play(wrong, right, right);
  await game.play("Bach", "Beethoven", "Beethoven");
  game.control("approve", { answer: "bach", approved: true });
  const again = arrive(game, { token: game.phones[0].token });
  const late = arrive(game, { name: "Late" });
  await until(() => membersOn(game.host)!.length === 3);
  const phase = game.state().phase;
  assert.equal(phase, "results");
  for (const { screen } of [game.host, cohost, ...game.phones, again, late]) {
    // The order of the lobby, and no team that nobody is in.
    const { teams } = screen.state!;
    assert.deepEqual(teams, [
      { name: owls, score: 0, members: ["Ari"] },
      { name: foxes, score: 0, members: ["Bo", "Cy"] },
      { name: bats, score: 0, members: ["Late"] },
    ]);
    for (const [, message] of screen.events)
      for (const team of (message?.teams ?? []) as Team[]) {
        assert.equal(team.score, 0);
        assert.ok(!("movement" in team));
      }
  }
  game.next();
  assert.deepEqual(scoresOn(game.phones[0]), [
    [foxes, 2000],
    [owls, 1000],
    [bats, 0],
  ]);
  assert.deepEqual(game.reports[0].teams, teamsOn(game.host));
});

test("the podium and the report have the teams beside the players", async () => {
  const game = teamParty(samePoints, [item(), item(4, "poll", [])], 6, {
    Ari: owls,
    Bo: foxes,
    Cy: foxes,
  });
  await game.play(right, right, right);
  await game.play(right, right, right);
  game.next();
  const expected = [
    { name: owls, score: 1000, members: ["Ari"] },
    { name: foxes, score: 1000, members: ["Bo", "Cy"] },
  ];
  for (const screen of [game.host, ...game.phones])
    assert.deepEqual(teamsOn(screen), expected);
  const [report] = game.reports;
  assert.deepEqual(report.teams, expected);
  assert.deepEqual(
    report.ranks.map(({ name, score }) => [name, score]),
    [
      ["Ari", 1000],
      ["Bo", 1000],
      ["Cy", 1000],
    ],
  );
});

test("a skipped question gives no team anything, and an early podium counts what was played", async () => {
  const game = teamParty(samePoints, [item(), item(), item()], 2, {
    Ari: owls,
    Bo: foxes,
  });
  await game.play(right, wrong);
  game.next();
  game.phones[1].send("vote", { index: 1, answer: right });
  game.control("skip");
  assert.deepEqual(position(game.state()), { index: 2, phase: "question" });
  assert.deepEqual(scoresOn(game.host), [
    [owls, 1000],
    [foxes, 0],
  ]);
  game.next();
  await until(() => game.state().phase === "results");
  game.control("podium");
  assert.deepEqual(
    game.reports[0].teams!.map(({ name, score }) => [name, score]),
    [
      [owls, 1000],
      [foxes, 0],
    ],
  );
});

test("a room of 100 that chooses at once is told together", async () => {
  const names = Array.from({ length: 100 }, (_, i) => "Player " + i);
  const game = party(room(), ...names);
  game.control("teams", { count: 6 });
  await until(() => game.state().ranks.length === 100);
  const { screen } = game.phones[99];
  const heard = screen.events.length;
  names.forEach((_, i) => choose(game, i, teamNames[i % 6]));
  await until(() => membersOn(game.host)!.flat().length === 106);
  assert.deepEqual(
    membersOn(game.phones[99])!.map((team) => team.length),
    [18, 18, 18, 18, 17, 17],
  );
  assert.ok(screen.events.length - heard <= 3, "not a message per player");
});
