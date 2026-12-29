import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { validate } from "../src/quiz.ts";
import { answersCsv, standingsCsv } from "../src/standings.ts";
import type { Question, Rank, Result, State, Team } from "../src/types.ts";
import { cover, coverage, everyRow } from "./pairs.ts";
import { party, room } from "./room.ts";
import {
  allowed,
  chosen,
  factors,
  followUp,
  isAllowed,
  meant,
  pairs,
  quizFor,
  riskyTriples,
  samples,
  shows,
  target,
  toAnswer,
  toMeaning,
  type Settings,
} from "./settings.ts";

// Plays a short game for every row of settings, on a clock that only moves when
// told to, and compares every screen and the report with what the guide says.
// The expected points are worked out here from the guide, never with src/.

const second = 1000;
const minute = 60 * second;
const steps = { golden: 2600, locked: 1450, spotlight: 2400 };
// Small changes are sent together, within this time.
const update = 50;
// How long the results stay in a game that moves on by itself.
const reading = 10;
const [owls, foxes] = ["Owls", "Foxes"];

type Name = "Ari" | "Bo" | "Cy" | "Di" | "Eve";
type Vote = { at: number; right: boolean };
type Votes = Partial<Record<Name, Vote>>;

// Who answers what, and how many seconds after the question opened. The others
// do not answer. Eve is only there if she comes late, and then never at first.
const votesOn: Record<string, Votes> = {
  [target]: {
    Ari: { at: 5, right: true },
    Bo: { at: 7, right: false },
    Di: { at: 10, right: true },
  },
  [followUp]: {
    Ari: { at: 5, right: false },
    Bo: { at: 5, right: true },
    Cy: { at: 5, right: true },
    Eve: { at: 5, right: true },
  },
};
// Di does not choose, and goes where the fewest are. So does Eve.
const teamOf: Record<Name, string> = {
  Ari: owls,
  Bo: foxes,
  Cy: owls,
  Di: foxes,
  Eve: owls,
};

// ------------------------------------------------- what the guide says

const isOpinion = ({ type }: Settings) =>
  !quizFor({ type } as Settings).questions[0].correct.length &&
  type !== "popular";
// Decided by the room. Speed does not count, and streaks stay as they are.
const isContest = ({ type, detail }: Settings) =>
  type === "popular" || detail === "closest";
const isNameless = ({ type, detail }: Settings) =>
  type === "anonymous" || (type === "open" && detail !== "named");

// "A correct live answer earns 500–1,000 points based on time remaining." The
// same points for everyone, and a game without a clock, always give 1,000.
function worthOf({ at }: Vote, { points, clock }: Settings) {
  const flat = points === "the same" || clock === "untimed";
  if (flat) return 1000;
  return points === "wide speed"
    ? Math.round(1 + (999 * (20 - at)) / 20)
    : Math.round(500 + (500 * (20 - at)) / 20);
}

function pointsFor(row: Settings, prompt: string, name: Name): number {
  const vote = votesOn[prompt][name];
  if (!vote) return 0;
  if (prompt === followUp) return vote.right ? worthOf(vote, row) : 0;
  if (row.event === "skip" || isOpinion(row)) return 0;
  const double = row.golden === "golden" ? 2 : 1;
  // Ari and Di have the most votes, and guess the same.
  if (isContest(row)) return vote.right ? 1000 * double : 0;
  const counts = vote.right || row.event === "approve";
  return counts ? worthOf(vote, row) * double : 0;
}

// Eve comes when the first answer is up.
const wasThere = (name: Name, round: number) => name !== "Eve" || round > 0;

type Standing = { score: number; streak?: number };

// The players and their teams after these rounds.
function standingsAfter(row: Settings, played: string[], names: Name[]) {
  const players = new Map<string, Standing>();
  const teams = new Map([owls, foxes].map((team) => [team, 0]));
  for (const name of names) players.set(name, { score: 0 });
  played.forEach((prompt, round) => {
    const present = names.filter((name) => wasThere(name, round));
    const graded =
      prompt === followUp ||
      !(row.event === "skip" || isOpinion(row) || isContest(row));
    for (const name of present) {
      const player = players.get(name)!;
      const earned = pointsFor(row, prompt, name);
      player.score += earned;
      if (graded) player.streak = earned ? (player.streak ?? 0) + 1 : 0;
    }
    // "A team gets the average of the points that its players earned in it."
    for (const [team, score] of teams) {
      const members = present.filter((name) => teamOf[name] === team);
      const total = members.reduce(
        (sum, name) => sum + pointsFor(row, prompt, name),
        0,
      );
      teams.set(team, score + total / members.length);
    }
  });
  return { players, teams };
}

// ------------------------------------------------- what any screen may get

const beforeReveal = new Set(["golden", "question", "locked", "card"]);

// Holds for every message that a phone got, at any time. Short messages in
// between only tell what is new, and no phase.
function nothingLeaks(row: Settings, message: Partial<State>, name: Name) {
  const { phase = "question", question, results = [], me } = message;
  const { ranks = [], teams = [] } = message;
  const text = JSON.stringify(message);
  assert.doesNotMatch(text, /"(meme|clip|approved|problem|cover)":/);
  if (beforeReveal.has(phase)) {
    assert.deepEqual(question?.correct ?? [], [], phase);
    assert.equal(question?.accept, undefined);
  }
  if (phase !== "spotlight" && phase !== "results")
    assert.equal(message.results, undefined, phase);
  if (row.standings === "open" || phase === "finished") return;
  for (const { score } of [...ranks, ...teams, ...(me ? [me] : [])])
    assert.equal(score, 0, "a secret total");
  assert.doesNotMatch(text, /"(movement|previousOrder)":/);
  for (const result of results)
    if (result.name !== name) {
      assert.equal(result.name, undefined, "whose answer it is");
      assert.ok(result.points <= 1, "what someone else earned");
    }
}

// ------------------------------------------------- the game

// The same order of questions and answers every time a row is played.
function dice(seed: number) {
  let state = seed + 1;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

function start(t: TestContext, row: Settings, seed: number) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(Math, "random", dice(seed));
  const { questions, ...quiz } = quizFor(row);
  const same = room(questions, {
    quiz,
    timings: "real",
    start: { mix: row.order === "mixed", untimed: row.clock === "untimed" },
  });
  const game = party(same, "Ari", "Bo", "Cy", "Di");
  const ok = (event: string, more?: object) =>
    assert.equal(game.control(event, more).error, undefined, event);
  if (row.teams === "in teams") {
    ok("teams", { count: 2 });
    for (const { send, name } of game.phones)
      if (name !== "Di")
        send("team", { pin: game.pin, team: teamOf[name as Name] });
  }
  if (row.pace === "by itself") ok("pace", { seconds: reading });
  // Every phone that a player has used. The last one is in their hand.
  const seats = new Map(
    game.phones.map(({ name, token, ...phone }) => [
      name as Name,
      { token: token!, phones: [phone] },
    ]),
  );
  const wait = (ms: number) => t.mock.timers.tick(ms);
  // The next step comes after this time, and not a moment earlier.
  function until(ms: number, phase: State["phase"]) {
    const { index, phase: now } = game.state();
    wait(ms - 1);
    assert.deepEqual([game.state().index, game.state().phase], [index, now]);
    wait(1);
    assert.equal(game.state().phase, phase);
  }
  wait(update);
  return { ...game, row, ok, seats, wait, until };
}
type Game = ReturnType<typeof start>;

const phonesOf = ({ seats }: Game) =>
  [...seats.values()].map(({ phones }) => phones.at(-1)!);
const phoneOf = ({ seats }: Game, name: Name) =>
  seats.get(name)!.phones.at(-1)!;

function comeBack(game: Game, name: Name) {
  const { token, phones } = game.seats.get(name)!;
  const phone = game.device();
  phones.push(phone);
  const reply = phone.send("join", { pin: game.pin, token });
  assert.equal(reply.error, undefined);
}

// A phone that loses its connection shows the same when it is back.
function reconnect(game: Game, name: Name) {
  game.wait(update);
  const { screen, drop } = phoneOf(game, name);
  const seen = (state?: State) =>
    JSON.parse(JSON.stringify({ ...state, serverTime: undefined }));
  const before = seen(screen.state);
  drop();
  comeBack(game, name);
  assert.deepEqual(seen(phoneOf(game, name).screen.state), before);
}

function comeLate(game: Game) {
  const phone = game.device();
  const { token, error } = phone.send("join", { pin: game.pin, name: "Eve" });
  assert.equal(error, undefined);
  game.seats.set("Eve", { token: token!, phones: [phone] });
}

// Everyone answers in time, seen from when the question opened.
function answer(game: Game, question: Question) {
  const { row, seats, wait } = game;
  const isTarget = question.prompt === target;
  const votes = Object.entries(votesOn[question.prompt])
    .filter(([name]) => seats.has(name as Name))
    .sort(([, a], [, b]) => a.at - b.at) as [Name, Vote][];
  const opened = Date.now();
  for (const [name, { at }] of votes) {
    wait(opened + at * second - Date.now());
    const { index } = game.state();
    const said = saidBy(row, question.prompt, name);
    const sent = { index, answer: toAnswer(question, said) };
    const { send } = phoneOf(game, name);
    assert.equal(send("vote", sent).error, undefined, name);
    assert.equal(send("vote", sent).error, "Already voted");
    if (isTarget && row.event === "reconnect" && name === "Ari")
      reconnect(game, name);
  }
}

// Voting ends by a button, when time is up, or without a clock when nobody is
// left to wait for. Then the answer comes up.
function reveal(game: Game, question: Question, before: string[]) {
  const { row, seats, state, until } = game;
  const silent = [...seats.keys()].filter(
    (name) => !votesOn[question.prompt][name],
  );
  const alone = row.clock === "untimed" && row.pace === "by itself";
  if (alone) for (const name of silent) phoneOf(game, name).drop();
  if (row.pace === "by the host") game.next();
  else until(alone ? minute : state().deadline - Date.now(), "locked");
  assert.equal(state().phase, "locked");
  // The standings would tell who was right before the answer is up.
  if (row.standings === "open") standingsMatch(game, state(), before);
  until(steps.locked, "spotlight");
  until(steps.spotlight, "results");
  if (alone) for (const name of silent) comeBack(game, name);
}

function moveOn({ row, next, state, until }: Game, played: string[]) {
  const [first, last] = played;
  const isGolden = first === followUp && row.golden === "golden";
  if (row.pace === "by the host") return next();
  const left = state().deadline - Date.now();
  assert.equal(left, reading * second - update, "time to read the results");
  until(left, last ? "finished" : isGolden ? "golden" : "question");
}

// ------------------------------------------------- what the screens show

const words = ({ type }: Settings) => (type === "open" ? "The moon" : "Moon");

const earnedBy = (results: Result[]) =>
  results.map(({ name, points }) => [name, points]);
const byName = (list: [string, number][]) =>
  Object.fromEntries(list.sort(([a], [b]) => (a < b ? -1 : 1)));

function standingsMatch(game: Game, state: State, played: string[]) {
  const { row, seats } = game;
  const { players, teams } = standingsAfter(row, played, [...seats.keys()]);
  assert.deepEqual(
    byName(state.ranks.map(({ name, score }) => [name, score])),
    byName([...players].map(([name, { score }]) => [name, score])),
  );
  const scores = state.ranks.map(({ score }) => score);
  assert.deepEqual(
    scores,
    scores.toSorted((a, b) => b - a),
  );
  teamsMatch(row, state.teams, teams);
}

function teamsMatch(
  row: Settings,
  shown: Team[] | undefined,
  teams: Map<string, number>,
) {
  if (row.teams === "alone") return assert.equal(shown, undefined);
  assert.equal(shown!.length, 2);
  for (const { name, score, members } of shown!) {
    assert.ok(Math.abs(score - teams.get(name)!) < 1e-6, `${name}: ${score}`);
    for (const member of members)
      assert.equal(teamOf[member as Name], name, member);
  }
  assert.ok(shown![0].score >= shown![1].score);
}

// What a player answered to a question, by name instead of by place.
const saidBy = (row: Settings, prompt: string, name: string) => {
  const { right } = votesOn[prompt][name as Name]!;
  if (prompt === target) return meant(row, right);
  return samples.single[right ? "right" : "wrong"];
};

// Every answer still means the same in the order of this question, and so does
// the key.
function answersMatch(row: Settings, question: Question, results: Result[]) {
  const { prompt, correct, type } = question;
  for (const { name, answer } of results) {
    if (!name) continue;
    const said = saidBy(row, prompt, name);
    assert.deepEqual(toMeaning(question, answer, said), said, name);
  }
  const key = saidBy(row, prompt, prompt === target ? "Ari" : "Bo");
  if (!correct.length || !Array.isArray(key)) return;
  const names = toMeaning(question, correct, key) as string[];
  // Only an ordering says something with the order of its key.
  if (type === "order") assert.deepEqual(names, key);
  else assert.deepEqual(names.toSorted(), key.toSorted());
}

// The results of the question with the settings, on the shared screen.
function resultsMatch(game: Game, played: string[]) {
  const { row, state, seats } = game;
  const { question, results, participants } = state();
  const names = [...seats.keys()];
  const present = names.filter((name) => wasThere(name, played.length - 1));
  // Whoever came while the answer was up did not take part.
  assert.equal(participants, present.length);
  // Whoever wrote what a host has hidden is gone from the screen, unless there
  // is another word.
  const hidden = row.event === "hide" && row.detail !== "several words";
  const voters = hidden ? ["Bo"] : ["Ari", "Bo", "Di"];
  const expected = voters.map((name) => [
    isNameless(row) ? undefined : name,
    pointsFor(row, target, name as Name),
  ]);
  const inOrder = (list: unknown[]) =>
    list.map((entry) => JSON.stringify(entry)).sort();
  assert.deepEqual(inOrder(earnedBy(results!)), inOrder(expected));
  if (row.event !== "hide") return answersMatch(row, question!, results!);
  for (const { screen } of [game.host, ...phonesOf(game)])
    assert.ok(!JSON.stringify(screen.state!.results).includes(words(row)));
}

function phonesMatch(game: Game, played: string[]) {
  const { row, seats } = game;
  const secret = row.standings === "secret";
  const { players } = standingsAfter(row, played, [...seats.keys()]);
  for (const name of seats.keys()) {
    const { me } = phoneOf(game, name).screen.state!;
    const { score, streak } = players.get(name)!;
    assert.equal(me!.score, secret ? 0 : score, name);
    assert.equal(me!.streak, streak, `${name}'s streak`);
  }
}

// ------------------------------------------------- one evening

function playQuestion(game: Game, played: string[]) {
  const { row, state, wait, until, ok } = game;
  const golden = state().phase === "golden";
  if (golden) until(steps.golden, "question");
  assert.equal(state().phase, "question");
  const question = state().question!;
  const isTarget = question.prompt === target;
  assert.equal(golden, isTarget && row.golden === "golden");
  assert.equal(state().deadline > 0, row.clock === "timed");
  answer(game, question);
  const before = [...played];
  played.push(question.prompt);
  if (isTarget && row.event === "skip") return ok("skip");
  reveal(game, question, before);
  if (isTarget && row.event === "approve")
    ok("approve", { answer: "FOX", approved: true });
  if (isTarget && row.event === "hide") ok("moderate", { word: words(row) });
  if (row.event === "late" && played.length === 1) comeLate(game);
  wait(update);
  if (isTarget) resultsMatch(game, played);
  if (row.standings === "open") standingsMatch(game, state(), played);
  phonesMatch(game, played);
  moveOn(game, played);
}

function reportMatches({ row, seats, reports }: Game, played: string[]) {
  assert.equal(reports.length, 1);
  const { rounds, ranks, teams } = JSON.parse(JSON.stringify(reports[0]));
  assert.deepEqual(
    rounds.map((round: { question: Question }) => round.question.prompt),
    played,
  );
  // The report keeps what a host has hidden from the screens.
  for (const { question, results } of rounds)
    answersMatch(row, question, results);
  const names = [...seats.keys()];
  const expected = standingsAfter(row, played, names);
  teamsMatch(row, teams, expected.teams);
  const lines = answersCsv(rounds).trim().split("\r\n").slice(1);
  const wanted = played.flatMap((prompt, round) =>
    row.event === "skip" && prompt === target
      ? []
      : names
          .filter((name) => votesOn[prompt][name] && wasThere(name, round))
          .map((name) => rowOf(row, prompt, name)),
  );
  assert.deepEqual(lines.map(withoutWords).sort(), wanted.sort());
  const total = (ranks as Rank[]).reduce((sum, { score }) => sum + score, 0);
  const sum = lines.reduce(
    (sum, line) => sum + Number(line.split(",").at(-2)),
    0,
  );
  assert.equal(sum, total, "the answers add up to the standings");
  const best = Math.max(...[...expected.players.values()].map((p) => p.score));
  const [, first] = standingsCsv(ranks, teams).split("\r\n");
  assert.match(first, new RegExp(`^1,"\\w+",${best}(,"(Owls|Foxes)")?$`));
}

// Question, player, points and seconds. `answersMatch` has compared the answers.
const withoutWords = (line: string) =>
  line.replace(/^("[^"]*","[^"]*"),"(?:[^"]|"")*",/, "$1,");

function rowOf(row: Settings, prompt: string, name: Name) {
  const isTarget = prompt === target;
  const vote = votesOn[prompt][name]!;
  const flat = row.points === "the same" || row.clock === "untimed";
  const nameless = isTarget && isNameless(row);
  const opinion = isTarget && isOpinion(row);
  const timed = !flat && !opinion && !(isTarget && isContest(row));
  const points = opinion ? "" : pointsFor(row, prompt, name);
  const who = nameless ? "Anonymous" : name;
  return `"${prompt}","${who}",${points},${timed ? vote.at : ""}`;
}

function playEvening(t: TestContext, row: Settings, seed: number) {
  const game = start(t, row, seed);
  const played: string[] = [];
  game.next();
  playQuestion(game, played);
  playQuestion(game, played);
  assert.equal(game.state().phase, "finished");
  assert.deepEqual(played.toSorted(), [followUp, target]);
  if (row.order === "as written") assert.equal(played[0], target);
  // Nobody has to wait any longer, also not for a secret.
  for (const { screen } of [game.host, ...phonesOf(game)]) {
    standingsMatch(game, screen.state!, played);
    assert.equal(screen.state!.secret, undefined);
  }
  reportMatches(game, played);
  for (const [name, { phones }] of game.seats)
    for (const { screen } of phones)
      for (const [, message] of screen.events) nothingLeaks(row, message, name);
}

// ------------------------------------------------- the rows

const name = (row: Settings) =>
  Object.entries(row)
    .filter(([key, value]) => value !== factors[key as keyof Settings][0])
    .map(([, value]) => value)
    .join(" · ") || "single";

test("the rows hold every pair of settings and the risky triples", (t) => {
  const sizeOf = (group: string[]) =>
    group.reduce((size, name) => size * factors[name as "type"].length, 1);
  for (const [label, wanted] of [
    ["pairs", pairs],
    ["risky triples", riskyTriples],
  ] as const) {
    const { possible, covered, missing } = coverage(
      chosen,
      allowed,
      wanted,
      shows,
    );
    assert.deepEqual(missing, []);
    const all = wanted.reduce((sum, group) => sum + sizeOf(group), 0);
    t.diagnostic(
      `${covered} of ${possible} ${label}, ${all - possible} excluded`,
    );
  }
  // Preserve the original two-mode budget independently of the expanded suite.
  const classicAllowed = allowed.filter((row) => row.points !== "wide speed");
  const classic = cover(classicAllowed, [...pairs, ...riskyTriples], shows);
  assert.deepEqual(
    coverage(classic, classicAllowed, [...pairs, ...riskyTriples], shows).missing,
    [],
  );
  assert.ok(classic.length < 150, `${classic.length} classic games`);
  t.diagnostic(`${classic.length} classic games`);
  // Three modes need at least 151 rows under the masks; this selection uses 152.
  assert.ok(chosen.length <= 152, `${chosen.length} games`);
  t.diagnostic(`${chosen.length} of ${allowed.length} possible games`);
});

test("a quiz can have every setting of the rows, and none that the rules exclude", () => {
  const isKept = (row: Settings) => {
    const quiz = quizFor(row);
    try {
      return isDeepStrictEqual(validate(structuredClone(quiz)), quiz);
    } catch {
      return false;
    }
  };
  // The events come later, in the game.
  const quizzes = everyRow({ ...factors, event: ["nothing"] } as const);
  for (const row of quizzes)
    assert.equal(isKept(row), isAllowed(row), name(row));
});

// Every Monday, all of them. See .github/workflows/properties.yml.
const everyGame = process.env.SETTINGS === "all";
if (everyGame)
  test(`all ${allowed.length} games`, async (t) => {
    for (const [seed, row] of allowed.entries())
      await t.test(name(row), (t) => playEvening(t, row, seed));
  });
else
  chosen.forEach((row, seed) =>
    test(name(row), (t) => playEvening(t, row, seed)),
  );
