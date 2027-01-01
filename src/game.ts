import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Server } from "socket.io";
import type { RoomConnection } from "./roomConnection.ts";
import { listenRequest } from "./socketRequest.ts";
import { isLocalHost } from "./identity.ts";
import {
  automaticDelay,
  awayAtLock,
  canVote,
  votingDeadline,
} from "./votingDeadline.ts";
import type { Quiz, State, Report, Rank, Result, Question } from "./types.ts";
import type { LiveReportResult, LiveReportWriter } from "./liveReport.ts";

import { isAnimal } from "./animals.ts";
import { withoutAnswer } from "./answers.ts";
import { award, withApproved, type Standing } from "./award.ts";
import { asked, cardsUpTo, isCard, onlyCards } from "./cards.ts";
import { withoutClip } from "./clip.ts";
import { memeTime, withoutMeme } from "./meme.ts";
import { mixOrderings, mixQuiz, shuffle } from "./mix.ts";
import { isClosest, nearest } from "./closest.ts";
import { favorites, popularPoints, popularScore } from "./popular.ts";
import {
  isNameless,
  awardsPoints,
  isScored,
  points,
  valid,
  worth,
} from "./scoring.ts";
import { forPlayer, namesOnly, visibleResults } from "./secrecy.ts";
import {
  smallestTeam,
  teamNames,
  teamRoster,
  teamStandings,
  validTeamCount,
} from "./teams.ts";
import { readAnswer, readAs, seenAs } from "./text.ts";
import { questionBox } from "./questionBox.ts";
import { boxOrphans, readLobby } from "./lobbySnapshot.ts";
import { validate } from "./quiz.ts";
import { eachOnce, hasWord, hideWord } from "./words.ts";

type CancelTimeout = () => void;

type Runtime = {
  now: () => number;
  // Run asynchronously and return a cancellation function. Only timers
  // marked keepAlive keep a local process running.
  scheduleTimeout: (
    callback: () => void,
    ms: number,
    options?: { keepAlive: boolean },
  ) => CancelTimeout;
  random: (max: number) => number;
  // Production adapters must use a cryptographically secure source here.
  anonymousRandom: (max: number) => number;
};

const localRuntime: Runtime = {
  now: () => Date.now(),
  scheduleTimeout(callback, ms, options) {
    const handle = setTimeout(callback, ms);
    if (!options?.keepAlive) handle.unref();
    return () => clearTimeout(handle);
  },
  random: (max) => Math.floor(Math.random() * max),
  anonymousRandom: randomInt,
};

// A scheduler may already have handed off a callback when it is canceled.
function armTimeout(
  runtime: Runtime,
  callback: () => void,
  ms: number,
  options?: { keepAlive: boolean },
): CancelTimeout {
  let pending = true;
  const cancel = runtime.scheduleTimeout(
    () => {
      if (!pending) return;
      pending = false;
      callback();
    },
    ms,
    options,
  );
  return () => {
    if (!pending) return;
    pending = false;
    cancel();
  };
}

type Player = {
  id: string;
  cheerAfter?: number;
  rank: Rank;
  vote?: Result;
  // The share of the time that was left. It decides what the vote can be worth.
  left?: number;
  joinKey?: string;
  lastPlace?: number;
  // Has been gone for so long that the next questions do not wait.
  away?: boolean;
  // When the last screen of this player lost its connection.
  lostAt?: number;
  team?: string;
  // The first round that this player can take part in.
  since: number;
};
type Session = {
  runtime: Runtime;
  reportKey: string;
  reportSnapshot?: Report;
  saving?: Promise<Reply>;
  questionBox: ReturnType<typeof questionBox<string>>;
  questionBoxUpdate?: CancelTimeout;
  cheersOff?: boolean;
  cheers?: { counts: number[]; timer: CancelTimeout };
  quiz: Quiz;
  pin: string;
  index: number;
  phase: State["phase"];
  deadline: number;
  displayed?: Question;
  previousOrder?: string[];
  loading?: { pictures: string[]; clip?: string; waiting: Set<RoomConnection> };
  players: Map<string, Player>;
  viewers: Map<RoomConnection, Player | null>;
  pendingHostId?: string;
  rounds: Report["rounds"];
  // After lock, only the round owns the results. This index stays server-side.
  voteIndices?: Map<string, number>;
  // Who took part in the latest round, and where they stood before it.
  counted: { playerId: string; before: Standing }[];
  // Wrong answers that a host has approved for it, as people read them.
  approved: string[];
  closed?: boolean;
  // Questions stay open until everyone has answered, or until a host ends them.
  untimed?: boolean;
  openedAt: number;
  // When the latest answer to this question came in.
  answeredAt?: number;
  // Seconds between the questions of a game that moves on by itself.
  auto?: number;
  paused?: boolean;
  problem?: string;
  // The address of the picture behind the lobby.
  cover?: string;
  // The names of the teams, if the host has turned them on.
  teams?: string[];
  // Join keys of removed players, whose phones may still try to come back.
  removed: Set<string>;
  timer?: CancelTimeout;
  update?: CancelTimeout;
  rosterChanged?: boolean;
};
type Reply = {
  myCorrect?: boolean;
  error?: string;
  pin?: string;
  token?: string;
};

function ranks(g: Session) {
  return [...g.players.values()]
    .map((p) => p.rank)
    .sort((a, b) => b.score - a.score);
}

const isSecret = (g: Session) => !!g.quiz.secret && g.phase !== "finished";

// The ranks as every screen may see them now.
function shownRanks(g: Session) {
  return isSecret(g)
    ? namesOnly([...g.players.values()].map((p) => p.rank))
    : ranks(g);
}

const membersOf = (g: Session) =>
  [...g.players.values()].map(({ rank, team, since }) => ({
    name: rank.name,
    team,
    since,
  }));

// The latest round counts for a team when it counts for its players.
function teamScores(g: Session, names: string[]) {
  const { index, quiz } = g;
  const rounds = g.phase === "locked" ? g.rounds.slice(0, -1) : g.rounds;
  const teams = teamStandings(names, membersOf(g), rounds);
  // The arrows of the players are gone once the next question or card opens.
  const number = index + 1 - cardsUpTo(quiz.questions, index);
  if (rounds.length === number && !isCard(quiz.questions[index])) return teams;
  return teams.map(({ movement, ...team }) => team);
}

// The teams as every screen may see them now.
function shownTeams(g: Session) {
  if (!g.teams) return;
  if (g.phase !== "lobby" && !isSecret(g)) return teamScores(g, g.teams);
  const all = teamRoster(g.teams, membersOf(g));
  return g.phase === "lobby" ? all : all.filter((t) => t.members.length);
}

function voteOf(g: Session, player: Player) {
  const index = g.voteIndices?.get(player.id);
  return index === undefined ? player.vote : latest(g).results[index];
}

function voteCount(g: Session) {
  return (
    g.voteIndices?.size ?? [...g.players.values()].filter((p) => p.vote).length
  );
}

function voteStatus(g: Session, player?: Player | null) {
  const vote = player && voteOf(g, player);
  return { voted: !!vote, myCorrect: undefined };
}

// Title cards leave no round behind, so the latest one is not that of the index.
const latest = (g: Session) => g.rounds.at(-1)!;

// How far the evening has come, without title cards in the count.
function progress({ quiz: { questions }, index }: Session) {
  const next = questions[index + 1];
  return {
    index,
    cards: cardsUpTo(questions, index) || undefined,
    cardNext: (next && isCard(next)) || undefined,
    total: asked(questions).length,
  };
}

// What the shared screen shows now. Phones get a part of it.
function describe(g: Session, results?: Result[]): State {
  const {
    pin,
    phase,
    deadline,
    quiz: { title, theme, music, tune, samePoints, speedMode },
  } = g;
  const state: State = {
    pin,
    title,
    theme,
    music,
    tune,
    samePoints,
    speedMode,
    ...progress(g),
    phase,
    deadline,
    serverTime: g.runtime.now(),
    ranks: shownRanks(g),
    teams: shownTeams(g),
    secret: isSecret(g) || undefined,
    count: voteCount(g),
    closed: g.closed,
    cheersOff: g.cheersOff,
    auto: g.auto,
    paused: g.paused,
    untimed: g.untimed,
  };
  if (g.loading) {
    state.pictures = g.loading.pictures;
    state.waiting = g.loading.waiting.size;
  }
  if ((phase === "question" || phase === "loading") && g.displayed?.clip)
    state.listen = true;
  if (["question", "locked", "card"].includes(phase) && g.displayed)
    state.question = withoutAnswer(g.displayed);
  if (phase === "results" && !state.secret)
    state.previousOrder = g.previousOrder;
  if (phase === "locked") state.participants = latest(g).participants;
  if (phase === "results" || phase === "spotlight") {
    state.question = g.displayed;
    state.results = results;
    state.participants = latest(g).participants;
  }
  return state;
}

function publish(g: Session, only?: RoomConnection) {
  if (!only) {
    g.update?.();
    g.update = undefined;
    g.rosterChanged = false;
  }
  if (!only && g.cheers && g.phase !== "results") clearCheers(g);
  const visible =
    g.phase === "results" || g.phase === "spotlight"
      ? visibleResults(latest(g).results)
      : undefined;
  const state = describe(g, visible?.results);
  // Only the shared screen plays the sound and the meme, and the meme only once
  // the answer is out.
  const question = state.question && withoutClip(withoutMeme(state.question));
  function send(socket: RoomConnection, player?: Player | null) {
    const index = player && visible ? g.voteIndices?.get(player.id) : undefined;
    const ownIndex =
      index === undefined ? undefined : visible?.ownIndices[index];
    socket.emit(
      "state",
      player
        ? {
            ...forPlayer(state, player.rank, ownIndex),
            question,
            ...voteStatus(g, player),
            questionBox: g.questionBox.view(player.id),
          }
        : {
            ...state,
            clip: g.loading?.clip,
            problem: g.problem,
            cover: state.phase === "lobby" ? g.cover : undefined,
            questionBox: g.questionBox.view(),
            hasHiddenWords:
              (state.phase === "results" &&
                latest(g).results.some((result) => result.hidden)) ||
              undefined,
            approved: g.approved.length ? g.approved : undefined,
          },
    );
  }
  if (only) send(only, g.viewers.get(only));
  else g.viewers.forEach((player, socket) => send(socket, player));
}

// Coalesce bursts of votes and joins. Only the joining socket needs the current photos.
function queueUpdate(g: Session, rosterChanged = false) {
  if (rosterChanged) g.rosterChanged = true;
  g.update ??= armTimeout(
    g.runtime,
    () => {
      if (g.phase === "lobby") return publish(g);
      const count = voteCount(g);
      const changed = g.rosterChanged
        ? { ranks: shownRanks(g), teams: shownTeams(g) }
        : {};
      for (const [socket, player] of g.viewers)
        socket.emit("progress", {
          count,
          ...voteStatus(g, player),
          ...changed,
          waiting: g.loading?.waiting.size,
        });
      g.rosterChanged = false;
      g.update = undefined;
    },
    50,
    { keepAlive: true },
  );
}

function awardPoints(g: Session, players: Player[]) {
  g.counted = players.map((player) => ({
    playerId: player.id,
    before: { ...player.rank, place: player.lastPlace },
  }));
  countRound(g, players);
}

// Only lobby players can be removed, so everyone counted in a round is still
// in the roster when results are regraded.
function countedPlayers(g: Session): Player[] {
  const roster = new Map([...g.players.values()].map((p) => [p.id, p]));
  return g.counted.map(({ playerId }) => {
    const player = roster.get(playerId);
    if (!player) throw new Error("Counted player missing from roster");
    return player;
  });
}

// Can be called again when the votes of the round are worth something else.
function countRound(g: Session, players: Player[]) {
  const { after, previousOrder } = award(
    g.counted.map(({ before }) => before),
    players.map((player) => voteOf(g, player)?.points ?? 0),
    isScored(g.quiz.questions[g.index]),
  );
  g.previousOrder = previousOrder;
  after.forEach(({ place, ...rank }, i) => {
    const player = players[i];
    Object.assign(player.rank, rank);
    player.lastPlace = place;
  });
}

// The room agrees that a typed answer should count. Grade the round again as if
// the quiz had accepted it from the start, so that undoing leaves no trace.
function approve(room: Room, g: Session, message: Message): Reply {
  const { answer, approved } = message;
  if (typeof answer !== "string" || typeof approved !== "boolean")
    return { error: "Invalid message" };
  if (g.phase !== "results") return { error: "Wait for the results." };
  const question = g.quiz.questions[g.index];
  if (question.type !== "text")
    return { error: "Only typed answers can be approved." };
  const key = readAnswer(answer);
  const wasWrong = latest(g).results.some(
    (vote) =>
      readAnswer(String(vote.answer)) === key &&
      !points(question, vote.answer, 1),
  );
  if (approved && !wasWrong) return { error: "Nobody gave that answer." };
  // Another host may have done the same just now.
  g.approved = g.approved.filter((other) => readAnswer(other) !== key);
  if (approved) g.approved.push(readAs(answer));
  const regraded = withApproved(question, g.approved);
  latest(g).question = withoutMeme(regraded);
  const players = countedPlayers(g);
  for (const player of players) {
    const vote = voteOf(g, player);
    if (vote)
      vote.points = points(
        regraded,
        vote.answer,
        player.left!,
        g.quiz.speedMode,
      );
  }
  countRound(g, players);
  // Leave time to see the new standings.
  schedule(room, g);
  publish(g);
  return {};
}

// Only the saved round keeps hidden answers. A null word restores all.
function moderate(g: Session, { word }: Message): Reply {
  const { type } = g.quiz.questions[g.index];
  if (g.phase !== "results" || (type !== "cloud" && type !== "open"))
    return { error: "Wait for a word cloud or open answers." };
  const { results } = latest(g);
  if (word === null) {
    for (const result of results) delete result.hidden;
  } else {
    if (typeof word !== "string" || word.length > 720)
      return { error: "Invalid message" };
    const matches = results.filter(({ answer }) => hasWord(answer, word));
    if (!matches.length) return { error: "Nobody gave that answer." };
    for (const result of matches) result.hidden = hideWord(result, word);
  }
  publish(g);
  return {};
}

// Only when voting has closed is it known which guess was nearest.
function settleClosest(question: Question, results: Result[]) {
  const { correct } = question;
  const guesses = results.map(({ answer }) => String(answer));
  const winners = nearest(String(correct), guesses);
  for (const vote of results)
    vote.points = winners.includes(String(vote.answer))
      ? popularPoints * worth(question)
      : 0;
}

// Only a closed vote has a winner. The winning answers become the round's key,
// so the reveal and the report show them like any other correct answer.
function settlePopularVote(g: Session, question: Question, results: Result[]) {
  const correct = favorites(results);
  const reward = popularPoints * worth(question);
  for (const vote of results)
    vote.points = popularScore(correct, vote.answer, reward);
  g.displayed = { ...(g.displayed ?? question), correct };
  return { ...question, correct };
}

function recordRound(g: Session, players: Player[]) {
  let question = g.quiz.questions[g.index];
  let votes = players.flatMap(({ id, vote }) => (vote ? [{ id, vote }] : []));
  // Registration order could link an anonymous choice back to its author.
  if (isNameless(question)) votes = shuffle(votes, g.runtime.anonymousRandom);
  const results = votes.map(({ vote }) => vote);
  g.voteIndices = new Map(votes.map(({ id }, index) => [id, index]));
  for (const player of players) delete player.vote;
  if (question.type === "popular")
    question = settlePopularVote(g, question, results);
  if (isClosest(question)) settleClosest(question, results);
  g.rounds.push({
    question: withoutMeme(question),
    results,
    participants: players.length,
  });
}

// Why a new player cannot join, if there is a reason.
function newcomerProblem(g: Session, socket: RoomConnection, name: string) {
  if (g.phase === "finished") return "Game over";
  if (g.reportSnapshot) return "The report is being saved.";
  if (g.closed) return "The host does not let in any new players";
  if (g.viewers.has(socket)) return "Already joined";
  if (!seenAs(name) || name.length > 24)
    return "Choose a name of 1 to 24 characters";
  for (const { rank } of g.players.values())
    if (seenAs(rank.name) === seenAs(name)) return "That name is taken";
}

// Takes a screen out of the game. The same player may have another tab open.
function vacate(g: Session, socket: RoomConnection) {
  const player = g.viewers.get(socket);
  g.viewers.delete(socket);
  if (player && ![...g.viewers.values()].includes(player))
    player.lostAt = g.runtime.now();
}

// Gives a player who has joined before their place back.
function rejoin(g: Session, socket: RoomConnection, token: string): Reply {
  const player = g.players.get(token);
  if (!player) return { error: "Please join again" };
  vacate(g, socket);
  g.viewers.set(socket, player);
  player.away = false;
  player.lostAt = undefined;
  publish(g, socket);
  return { pin: g.pin, token };
}

function picturesIn({ image, options }: Question) {
  const all = [image, ...options.map((option) => option.image)];
  return [...new Set(all.filter((url): url is string => !!url))];
}

type Message = Record<string, unknown>;
type Timings = {
  goldenMs?: number;
  lockedMs: number;
  spotlightMs: number;
  // A game that moves on by itself waits this long for pictures, and leaves the
  // last player this long to see whether the answer was right.
  loadingMs?: number;
  allInMs?: number;
  // Without a time limit, a phone that dropped out has this long to come back.
  lostMs?: number;
};
type Photos = {
  present: (question: Question) => Question;
  // Without it, a game has no cover.
  publish?: (image?: string) => string | undefined;
  clear: () => void;
};
// A trusted allocator atomically reserves an available PIN, or the requested
// PIN for a handoff. Release must be idempotent and affect only that lease.
export type PinLeases = {
  reserve: (pin?: string) => { pin: string; release: () => void } | undefined;
};

// Each server owns one room. Sockets can stay connected across sessions,
// so resolve the active game when a message arrives.
type Room = {
  runtime: Runtime;
  hostAuthority: (principal: unknown) => boolean;
  pinLeases?: PinLeases;
  releasePin?: () => void;
  current?: Session;
  revision: number;
  pendingWork: number;
  getQuiz: (id: string) => Quiz | undefined | Promise<Quiz | undefined>;
  closed?: boolean;
  save: LiveReportWriter;
  photos?: Photos;
  timings: Timings;
};

function timedPhase(
  g: Session,
  phase: "golden" | "locked" | "spotlight",
  duration: number,
  advance: () => void,
) {
  g.timer?.();
  g.phase = phase;
  g.deadline = g.runtime.now() + duration;
  g.timer = armTimeout(g.runtime, advance, duration);
  publish(g);
}

const hasScreen = (g: Session) => [...g.viewers.values()].includes(null);

// How long a game that moves on by itself stays where a host would press a
// button. Nothing when it has to wait for one.
function stay(g: Session, { loadingMs = 20_000 }: Timings) {
  const meme = g.quiz.questions[g.index]?.meme;
  return automaticDelay(
    {
      auto: g.auto,
      hasScreen: hasScreen(g),
      phase: g.phase,
      paused: g.paused,
      mediaSeconds: meme ? memeTime(meme.text) : 0,
    },
    loadingMs,
  );
}

// Starts the countdown over, or clears it. Every other phase has its own timer.
function schedule(room: Room, g: Session) {
  if (g.reportSnapshot || (g.phase !== "loading" && g.phase !== "results"))
    return;
  g.timer?.();
  const ms = stay(g, room.timings);
  g.deadline = ms ? g.runtime.now() + ms : 0;
  if (ms) g.timer = armTimeout(g.runtime, () => goOn(room, g), ms);
}

// The next step failed. A game that moves on by itself stops here, because a
// host may have to make room on the disk first.
function stop(room: Room, g: Session, error: string): Reply {
  if (!g.auto) return { error };
  g.paused = true;
  g.problem = error;
  schedule(room, g);
  tellHosts(g, { paused: true, problem: error, deadline: g.deadline });
  return { error };
}

const aMinute = 60_000;
const timeFor = (g: Session) => 1000 * g.quiz.questions[g.index].seconds;

// Keep the room's live players behind the pure deadline decision.
function endOfVoting(g: Session, timings: Timings) {
  return votingDeadline(
    {
      untimed: g.untimed,
      auto: g.auto,
      deadline: g.deadline,
      openedAt: g.openedAt,
      answeredAt: g.answeredAt,
      players: g.players.values(),
    },
    timings,
  );
}

// Every answer, arrival and lost phone can change who is left to wait for.
function endVotingInTime(room: Room, g: Session) {
  if (g.phase !== "question") return;
  g.timer?.();
  const ms = endOfVoting(g, room.timings) - g.runtime.now();
  if (ms < Infinity) g.timer = armTimeout(g.runtime, () => lock(room, g), ms);
}

function beginVoting(room: Room, g: Session) {
  g.loading = undefined;
  const { timings } = room;
  const { golden } = g.quiz.questions[g.index];
  const ask = () => {
    g.timer?.();
    g.phase = "question";
    g.answeredAt = undefined;
    g.openedAt = g.runtime.now();
    g.deadline = g.untimed ? 0 : g.openedAt + timeFor(g);
    endVotingInTime(room, g);
    publish(g);
  };
  // The announcement takes no time from the players.
  if (golden) timedPhase(g, "golden", timings.goldenMs ?? 2600, ask);
  else ask();
}

function lock(room: Room, g: Session) {
  const { timings } = room;
  const { lostMs = aMinute } = timings;
  // Freeze eligibility when voting closes. Late joins can watch the reveal.
  const players = [...g.players.values()];
  for (const player of players) {
    player.away = awayAtLock(player, g.openedAt, g.runtime.now(), lostMs);
  }
  recordRound(g, players);
  timedPhase(g, "locked", timings.lockedMs, () => {
    if (awardsPoints(g.quiz.questions[g.index])) awardPoints(g, players);
    timedPhase(g, "spotlight", timings.spotlightMs, () => {
      g.phase = "results";
      schedule(room, g);
      publish(g);
    });
  });
}

// Stays up until a host goes on, also in a game that moves on by itself. Nobody
// races against a clock here, so nobody has to wait for the photo.
function showCard(g: Session) {
  g.timer?.();
  g.phase = "card";
  g.deadline = 0;
  publish(g);
}

function startRound(room: Room, g: Session, index: number): Reply {
  const { photos } = room;
  const question = g.quiz.questions[index];
  try {
    g.displayed = photos ? photos.present(question) : question;
  } catch {
    return stop(room, g, "Cannot load question photos or sound.");
  }
  settleTeams(g);
  g.paused = g.problem = undefined;
  g.index = index;
  g.previousOrder = undefined;
  g.approved = [];
  g.voteIndices = undefined;
  for (const p of g.players.values()) {
    delete p.vote;
    delete p.rank.movement;
  }
  if (isCard(question)) {
    showCard(g);
    return {};
  }
  const pictures = photos ? picturesIn(g.displayed) : [];
  const clip = photos && g.displayed.clip;
  if (!pictures.length && !clip) {
    beginVoting(room, g);
    return {};
  }
  // Wait only for screens connected at the start of the round. A host can
  // continue explicitly if a phone is locked or a download has failed. Phones
  // have no sound to load.
  const loads = ([socket, player]: [RoomConnection, Player | null]) =>
    socket.id !== g.pendingHostId && (pictures.length || !player);
  g.phase = "loading";
  g.loading = {
    pictures,
    clip,
    waiting: new Set([...g.viewers].filter(loads).map(([socket]) => socket)),
  };
  schedule(room, g);
  publish(g);
  return {};
}

function settleReport(room: Room, g: Session, result: LiveReportResult): Reply {
  room.pendingWork--;
  g.saving = undefined;
  if (room.current !== g) return { error: "Game unavailable" };
  switch (result.status) {
    case "not-written":
      g.reportSnapshot = undefined;
      return stop(
        room,
        g,
        "Could not save report. Check disk space and retry.",
      );
    case "uncertain":
      return stop(
        room,
        g,
        "Could not save report. Retry to confirm it was saved.",
      );
    case "conflict":
      return stop(
        room,
        g,
        "Could not save report. A different report was already saved for this game.",
      );
    case "committed":
      g.reportSnapshot = undefined;
      g.paused = g.problem = undefined;
      g.phase = "finished";
      publish(g);
      return {};
  }
}

function finish(room: Room, g: Session): Reply | Promise<Reply> {
  if (g.saving) return g.saving;
  g.reportSnapshot ??= structuredClone({
    title: g.quiz.title,
    date: new Date(g.runtime.now()).toISOString(),
    ranks: ranks(g),
    ...(g.teams && { teams: teamScores(g, g.teams) }),
    rounds: g.rounds,
  });
  g.timer?.();
  g.deadline = 0;
  room.pendingWork++;
  let result: ReturnType<LiveReportWriter>;
  try {
    result = room.save(g.reportSnapshot, g.reportKey);
  } catch {
    return settleReport(room, g, { status: "uncertain" });
  }
  if (!(result instanceof Promise)) return settleReport(room, g, result);
  g.saving = result.then(
    (outcome) => settleReport(room, g, outcome),
    () => settleReport(room, g, { status: "uncertain" }),
  );
  return g.saving;
}

function close(room: Room) {
  // A pending load belongs to the room it saw before yielding, even if a
  // competing game has already started and closed by the time it returns.
  room.revision++;
  const g = room.current;
  if (!g) return;
  try {
    g.timer?.();
    g.update?.();
    g.questionBoxUpdate?.();
    clearCheers(g);
    for (const socket of g.viewers.keys()) socket.emit("closed");
    room.photos?.clear();
  } finally {
    room.current = undefined;
    const release = room.releasePin;
    room.releasePin = undefined;
    release?.();
  }
}

// A game starts without its cover rather than not at all.
function coverOf({ photos }: Room, { image }: Quiz) {
  try {
    return photos?.publish?.(image);
  } catch {
    return undefined;
  }
}

function isHost(room: Room, socket: RoomConnection) {
  try {
    return room.hostAuthority(socket.data.principal) === true;
  } catch {
    // An unavailable authority does not grant access.
    return false;
  }
}

function loadFailure(): Reply {
  return {
    error: "Cannot load quiz. Check the quiz and its photo and sound files.",
  };
}

function startUnavailable(
  room: Room,
  socket: RoomConnection,
  revision: number,
): Reply | undefined {
  if (room.closed || socket.connected === false)
    return { error: "Game unavailable" };
  if (!isHost(room, socket)) return { error: "Host only" };
  const game = room.current;
  if (game && game.phase !== "finished")
    return { pin: game.pin, error: "A game is already running. End it first." };
  if (room.revision !== revision)
    return { error: "The game has already moved on." };
}

function start(
  room: Room,
  socket: RoomConnection,
  message: Message,
): Reply | Promise<Reply> {
  if (!isHost(room, socket)) return { error: "Host only" };
  const revision = room.revision;
  const unavailable = startUnavailable(room, socket, revision);
  if (unavailable) return unavailable;
  room.pendingWork++;
  let quiz: ReturnType<Room["getQuiz"]>;
  try {
    quiz =
      typeof message.id === "string" ? room.getQuiz(message.id) : undefined;
  } catch {
    room.pendingWork--;
    return loadFailure();
  }
  function complete(loaded: Quiz | undefined) {
    try {
      return (
        startUnavailable(room, socket, revision) ??
        startLoaded(room, socket, message, loaded)
      );
    } finally {
      room.pendingWork--;
    }
  }
  return quiz instanceof Promise
    ? quiz.then(complete, () => {
        room.pendingWork--;
        return startUnavailable(room, socket, revision) ?? loadFailure();
      })
    : complete(quiz);
}

function newLobby(
  runtime: Runtime,
  quiz: Quiz,
  pin: string,
  reportKey: string,
): Session {
  return {
    runtime,
    reportKey,
    quiz,
    pin,
    index: 0,
    openedAt: 0,
    phase: "lobby",
    deadline: 0,
    questionBox: questionBox<string>(),
    players: new Map(),
    viewers: new Map(),
    rounds: [],
    counted: [],
    approved: [],
    removed: new Set(),
  };
}

function startLoaded(
  room: Room,
  socket: RoomConnection,
  message: Message,
  quiz: Quiz | undefined,
): Reply {
  const { mix } = message;
  const untimed = message.untimed === true || undefined;
  if (!quiz?.questions?.length) return { error: "Choose a saved quiz" };
  if (!asked(quiz.questions).length) return { error: onlyCards };
  // One mixed copy lasts the whole game, so that a phone that comes back, the
  // reveal and the report all agree. The saved quiz is never changed.
  quiz =
    mix === true
      ? mixQuiz(quiz, room.runtime.random)
      : mixOrderings(quiz, room.runtime.random);
  // Without a time there is no speed to reward.
  if (untimed) quiz = { ...quiz, samePoints: true };
  let lease: ReturnType<PinLeases["reserve"]>;
  try {
    lease = room.pinLeases?.reserve();
  } catch {
    return { error: "Game unavailable" };
  }
  if (room.pinLeases && (!lease || !/^\d{6}$/.test(lease.pin))) {
    lease?.release();
    return { error: "Game unavailable" };
  }
  const pin = lease?.pin ?? String(randomInt(100000, 1000000));
  try {
    close(room);
    const lobby = newLobby(room.runtime, quiz, pin, randomUUID());
    lobby.untimed = untimed;
    lobby.cover = coverOf(room, quiz);
    lobby.viewers.set(socket, null);
    // The start request can finish after its tab navigated away. Confirm
    // the live screen on resume or when that host advances the game.
    lobby.pendingHostId = socket.id;
    room.current = lobby;
    room.releasePin = lease?.release;
    publish(room.current);
    return { pin };
  } catch (error) {
    // A reservation must not survive a start that did not complete.
    room.current = undefined;
    room.releasePin = undefined;
    lease?.release();
    throw error;
  }
}

function resume(room: Room, socket: RoomConnection, { pin }: Message): Reply {
  const game = room.current;
  if (!isHost(room, socket) || !game || game.pin !== pin)
    return { error: "Game unavailable" };
  if (game.pendingHostId === socket.id) delete game.pendingHostId;
  const waiting = !hasScreen(game);
  game.viewers.set(socket, null);
  // Someone can see the game again, so it may move on.
  if (waiting) schedule(room, game);
  publish(game, socket);
  return { pin };
}

function classifyGuest(g: Session, { name, token, joinKey }: Message) {
  if (token !== undefined && (typeof token !== "string" || !token))
    return { kind: "invalid", error: "Please join again" } as const;
  if (
    joinKey !== undefined &&
    (typeof joinKey !== "string" || !/^[a-f0-9]{32}$/.test(joinKey))
  )
    return { kind: "invalid", error: "Invalid join key" } as const;
  const nickname = typeof name === "string" ? name.trim() : "";
  if (typeof token === "string")
    return g.players.has(token)
      ? ({ kind: "returning", token } as const)
      : ({ kind: "invalid", error: "Please join again" } as const);
  // A retry can arrive before the client ever received its server-issued token.
  for (const [key, p] of g.players)
    if (joinKey && p.joinKey === joinKey)
      return p.rank.name === nickname
        ? ({ kind: "returning", token: key } as const)
        : ({ kind: "invalid", error: "Join key already used" } as const);
  if (joinKey && g.removed.has(joinKey))
    return { kind: "invalid", error: "Please join again" } as const;
  return { kind: "new", nickname, joinKey } as const;
}

function join(
  g: Session | undefined,
  socket: RoomConnection,
  { pin, name, token, joinKey, animal }: Message,
): Reply {
  if (!g || g.pin !== pin) return { error: "Check your game PIN" };
  const guest = classifyGuest(g, { name, token, joinKey });
  if (guest.kind === "invalid") return { error: guest.error };
  if (guest.kind === "returning") return rejoin(g, socket, guest.token);
  const problem = newcomerProblem(g, socket, guest.nickname);
  if (problem) return { error: problem };
  const key = randomBytes(24).toString("hex");
  const since = g.rounds.length;
  const rank: Rank = { name: guest.nickname, score: 0 };
  if (isAnimal(animal)) rank.animal = animal;
  const player: Player = {
    id: randomUUID(),
    rank,
    joinKey: guest.joinKey,
    since,
  };
  g.players.set(key, player);
  g.viewers.set(socket, player);
  if (g.phase !== "lobby") {
    settleTeams(g);
    publish(g, socket);
  }
  queueUpdate(g, true);
  return { pin, token: key };
}

// The host knows players by name. Names are unique, and tokens stay secret.
function remove(g: Session, { name }: Message): Reply {
  if (g.phase !== "lobby")
    return { error: "You can only remove players in the lobby." };
  const [token, player] =
    [...g.players].find(([, { rank }]) => rank.name === name) ?? [];
  if (!token || !player) return { error: "That player has already left." };
  g.players.delete(token);
  if (player.joinKey) g.removed.add(player.joinKey);
  for (const [socket, seat] of g.viewers)
    if (seat === player) {
      g.viewers.delete(socket);
      socket.emit("removed");
    }
  publish(g);
  return {};
}

// The host chooses in the lobby. Zero is a game without teams. Whoever was in a
// team that is gone has to choose again.
function setTeams(g: Session, { count }: Message): Reply {
  if (g.phase !== "lobby") return { error: "Choose this in the lobby." };
  if (!validTeamCount(count))
    return { error: `Choose 2 to ${teamNames.length} teams.` };
  g.teams = count ? teamNames.slice(0, count) : undefined;
  for (const player of g.players.values())
    if (!g.teams?.includes(player.team ?? "")) delete player.team;
  publish(g);
  return {};
}

function chooseTeam(
  g: Session | undefined,
  socket: RoomConnection,
  { pin, team }: Message,
): Reply {
  const player = g?.viewers.get(socket);
  if (!g || !player || g.pin !== pin) return { error: "Join the game first." };
  if (!g.teams) return { error: "This game has no teams." };
  if (g.phase !== "lobby")
    return { error: "The quiz has started. The teams stay as they are." };
  if (typeof team !== "string" || !g.teams.includes(team))
    return { error: "Choose one of the teams." };
  player.team = team;
  queueUpdate(g, true);
  return {};
}

// Everyone who has no team yet goes where the fewest are.
function settleTeams({ teams, players }: Session) {
  if (!teams) return;
  const all = [...players.values()];
  for (const player of all) player.team ??= smallestTeam(teams, all);
}

// The host chooses in the lobby. Zero leaves every step to a button.
function setPace(g: Session, { seconds }: Message): Reply {
  if (g.phase !== "lobby") return { error: "Choose this in the lobby." };
  if (
    typeof seconds !== "number" ||
    !Number.isInteger(seconds) ||
    (seconds !== 0 && (seconds < 5 || seconds > 60))
  )
    return { error: "Choose 5 to 60 seconds." };
  g.auto = seconds || undefined;
  tellHosts(g, { auto: g.auto ?? 0 });
  return {};
}

function pause(room: Room, g: Session, { paused }: Message): Reply {
  if (typeof paused !== "boolean") return { error: "Invalid message" };
  if (!g.auto) return { error: "This game does not move on by itself." };
  g.paused = paused || undefined;
  g.problem = undefined;
  schedule(room, g);
  tellHosts(g, { paused, problem: "", deadline: g.deadline });
  return {};
}

// Phones do not need to know, so leave their screens alone.
function tellHosts(g: Session, change: Partial<State>) {
  for (const [viewer, player] of g.viewers)
    if (!player)
      viewer.emit("progress", { serverTime: g.runtime.now(), ...change });
}

function castVote(
  room: Room,
  socket: RoomConnection,
  { index, answer }: Message,
): Reply {
  const g = room.current;
  const player = g?.viewers.get(socket);
  if (!player || !g) return { error: "Voting is closed" };
  const now = g.runtime.now();
  const decision = canVote(g, index, now, !!player.vote);
  if (decision === "closed") return { error: "Voting is closed" };
  if (decision === "duplicate") return { error: "Already voted" };
  const q = g.quiz.questions[g.index];
  if (!valid(q, answer)) return { error: "Invalid answer" };
  const { samePoints } = g.quiz;
  const left = samePoints ? 1 : (g.deadline - now) / timeFor(g);
  const vote: Result = {
    answer: eachOnce(answer),
    points: points(q, answer, left, g.quiz.speedMode),
  };
  if (!isNameless(q)) vote.name = player.rank.name;
  // Without a time there is nothing to compare, on screen or in the report.
  if (isScored(q) && !samePoints)
    vote.elapsedMs = Math.max(0, now - (g.deadline - timeFor(g)));
  player.vote = vote;
  player.left = left;
  g.answeredAt = now;
  queueUpdate(g);
  endVotingInTime(room, g);
  return { myCorrect: undefined };
}

function skipQuestion(room: Room, g: Session): Reply | Promise<Reply> {
  if (g.phase !== "question" || g.runtime.now() >= endOfVoting(g, room.timings))
    return { error: "The question is no longer open." };
  g.timer?.();
  g.deadline = 0;
  g.rounds.push({
    question: g.quiz.questions[g.index],
    results: [],
    skipped: true,
  });
  for (const player of g.players.values()) delete player.vote;
  // If loading or saving fails, the host can retry from the skipped round.
  g.displayed = undefined;
  g.phase = "results";
  const reply = goOn(room, g);
  if (reply instanceof Promise)
    return reply.then((value) => {
      if (value.error && room.current === g) publish(g);
      return value;
    });
  if (reply.error) publish(g);
  return reply;
}

function advance(
  room: Room,
  g: Session,
  socket: RoomConnection,
): Reply | Promise<Reply> {
  if (g.pendingHostId === socket.id) delete g.pendingHostId;
  return goOn(room, g);
}

// What comes next, for a host's button and for the timer alike.
function goOn(room: Room, g: Session): Reply | Promise<Reply> {
  if (g.reportSnapshot && g.phase !== "finished") return finish(room, g);
  if (g.phase === "finished") return { error: "Game over" };
  if (g.phase === "locked" || g.phase === "spotlight")
    return { error: "Wait for the results." };
  if (g.phase === "golden") return { error: "Wait for the question." };
  if (g.phase === "loading") {
    beginVoting(room, g);
    return {};
  }
  if (g.phase === "question") {
    lock(room, g);
    return {};
  }
  if (g.phase === "lobby")
    return g.players.size
      ? startRound(room, g, 0)
      : { error: "Wait for a player to join." };
  if (g.index + 1 < g.quiz.questions.length)
    return startRound(room, g, g.index + 1);
  return finish(room, g);
}

function watchReadiness(room: Room, socket: RoomConnection) {
  function ready() {
    const game = room.current;
    if (!game?.loading?.waiting.delete(socket)) return;
    if (!game.loading.waiting.size) beginVoting(room, game);
    else queueUpdate(game);
  }
  socket.on("disconnect", () => {
    const game = room.current;
    if (!game) return;
    vacate(game, socket);
    ready();
    if (game.auto && !hasScreen(game)) schedule(room, game);
    endVotingInTime(room, game);
  });
  socket.on("picturesReady", (message, ack) => {
    const game = room.current;
    if (game && message?.pin === game.pin && message.index === game.index)
      ready();
    if (typeof ack === "function") ack();
  });
}

function clearCheers(g: Session) {
  g.cheers?.timer?.();
  g.cheers = undefined;
}

function allowCheers(g: Session, { enabled }: Message): Reply {
  if (typeof enabled !== "boolean") return { error: "Invalid message" };
  g.cheersOff = !enabled;
  if (!enabled) clearCheers(g);
  for (const viewer of g.viewers.keys())
    viewer.emit("progress", { cheersOff: g.cheersOff });
  return {};
}

function cheer(g: Session | undefined, socket: RoomConnection, body: Message) {
  const player = g?.viewers.get(socket);
  if (
    !g ||
    !player ||
    g.cheersOff ||
    (g.phase !== "results" && g.phase !== "finished")
  )
    return;
  const now = g.runtime.now();
  if (
    now < (player.cheerAfter ?? 0) ||
    body?.pin !== g.pin ||
    body.index !== g.index ||
    body.phase !== g.phase
  )
    return;
  const kind = body.kind;
  if (kind !== 0 && kind !== 1 && kind !== 2) return;
  player.cheerAfter = now + 500;
  if (!g.cheers) {
    const counts = [0, 0, 0];
    const timer = armTimeout(
      g.runtime,
      () => {
        g.cheers = undefined;
        for (const [viewer, phone] of g.viewers)
          if (!phone) viewer.emit("cheers", counts);
      },
      250,
      { keepAlive: true },
    );
    g.cheers = { counts, timer };
  }
  g.cheers.counts[kind]++;
}

export type HostEvent =
  | "next"
  | "skip"
  | "end"
  | "podium"
  | "remove"
  | "allowCheers"
  | "questionBox"
  | "door"
  | "teams"
  | "pace"
  | "pause"
  | "approve"
  | "moderate";

// Update the box independently of quiz phases and coalesce bursts of support.
function questionBoxChanged(g: Session, error?: string): Reply {
  if (error) return { error };
  g.questionBoxUpdate ??= armTimeout(
    g.runtime,
    () => {
      g.questionBoxUpdate = undefined;
      for (const [socket, player] of g.viewers)
        socket.emit("progress", {
          questionBox: g.questionBox.view(player?.id) ?? null,
        });
    },
    50,
  );
  return {};
}

function guestQuestions(room: Room, socket: RoomConnection) {
  function receive(action: "submit" | "support", { pin, id, text }: Message) {
    const g = room.current;
    const player = g?.viewers.get(socket);
    if (!g || !player || pin !== g.pin)
      return { error: "Join the game first." };
    if (g.reportSnapshot && g.phase !== "finished")
      return { error: "The report is being saved." };
    return questionBoxChanged(
      g,
      g.questionBox[action](player.id, action === "submit" ? text : id),
    );
  }
  listenRequest(socket, "askHost", (body) => receive("submit", body));
  listenRequest(socket, "supportHostQuestion", (body) =>
    receive("support", body),
  );
}

function moderateQuestionBox(g: Session, { action, id }: Message) {
  return questionBoxChanged(g, g.questionBox.moderate(action, id));
}

function hostAction(
  room: Room,
  socket: RoomConnection,
  event: HostEvent,
  body: Message,
  anytime: boolean,
): Session | Reply {
  const g = room.current;
  if (!g || !isHost(room, socket) || g.viewers.get(socket) !== null)
    return { error: "Host only" };
  const { pin, index, phase } = body;
  const current = g.index === index && g.phase === phase;
  if (g.pin !== pin || !(anytime || current))
    return { error: "The game has already moved on." };
  if (g.reportSnapshot && event !== "next" && event !== "podium")
    return { error: "The report is being saved." };
  return g;
}

function hostControls(room: Room, socket: RoomConnection) {
  function control(
    event: HostEvent,
    apply: (g: Session, body: Message) => Reply | Promise<Reply>,
    anytime = false,
  ) {
    listenRequest(socket, event, (body) => {
      const action = hostAction(room, socket, event, body, anytime);
      return "quiz" in action ? apply(action, body) : action;
    });
  }
  control("allowCheers", allowCheers);
  control("questionBox", moderateQuestionBox, true);
  control("remove", remove);
  control("pace", setPace);
  control("teams", setTeams);
  // The timer can win a race against the button. Then hold the next results.
  control("pause", (g, body) => pause(room, g, body), true);
  control(
    "door",
    (g, { closed }) => {
      if (typeof closed !== "boolean") return { error: "Invalid message" };
      g.closed = closed;
      tellHosts(g, { closed });
      return {};
    },
    true,
  );
  control("moderate", moderate);
  control("approve", (g, body) => approve(room, g, body));
  control("next", (g) => advance(room, g, socket));
  control("skip", (g) => skipQuestion(room, g));
  // Ends the evening early. Only results have been counted and recorded, and
  // they still stand during a break.
  control("podium", (g) =>
    g.phase === "results" || (g.phase === "card" && g.rounds.length)
      ? finish(room, g)
      : { error: "Wait for the results." },
  );
  control(
    "end",
    (g, { index, phase, confirmed }) => {
      // The game may move on by itself while a host reads "Close the game?".
      if (confirmed !== true && !(g.index === index && g.phase === phase))
        return { error: "The game has already moved on." };
      close(room);
      return {};
    },
    true,
  );
}

// Trusted routing may admit the first join before binding the remaining listeners.
function admit(
  room: Room,
  socket: RoomConnection,
  body: Record<string, unknown>,
) {
  const reply = join(room.current, socket, body);
  if (room.current) endVotingInTime(room, room.current);
  return reply;
}

function connect(room: Room, socket: RoomConnection) {
  watchReadiness(room, socket);
  socket.on("cheer", (body) => cheer(room.current, socket, body));
  listenRequest(socket, "active", () =>
    isHost(room, socket) ? { pin: room.current?.pin } : { error: "Host only" },
  );
  listenRequest(socket, "start", (body) => start(room, socket, body));
  listenRequest(socket, "resume", (body) => resume(room, socket, body));
  listenRequest(socket, "join", (body) => admit(room, socket, body));
  listenRequest(socket, "vote", (body) => castVote(room, socket, body));
  listenRequest(socket, "team", (body) =>
    chooseTeam(room.current, socket, body),
  );

  hostControls(room, socket);
  guestQuestions(room, socket);
}

// Only exactly canonical quiz data can cross the boundary. The validator also
// checks keys and media, but its normalizations must leave the mixed quiz intact.
function canonicalLobbyQuiz(input: unknown, untimed?: true): Quiz {
  let quiz: Quiz;
  try {
    quiz = validate(input);
  } catch {
    throw Error("Invalid lobby quiz");
  }
  const canonical: Quiz = JSON.parse(JSON.stringify(quiz));
  if (
    !isDeepStrictEqual(canonical, input) ||
    !asked(canonical.questions).length ||
    (untimed && !canonical.samePoints)
  )
    throw Error("Invalid lobby quiz");
  return canonical;
}

function takeLobbySnapshot(room: Room) {
  const g = room.current;
  if (
    room.closed ||
    room.pendingWork ||
    g?.phase !== "lobby" ||
    g.pendingHostId ||
    g.viewers.size ||
    g.update ||
    g.questionBoxUpdate ||
    g.timer ||
    g.loading ||
    g.saving ||
    g.reportSnapshot
  )
    throw Error("Lobby is not ready for handoff");
  const players = [...g.players].map(([token, p]) => {
    // vacate supplies the time when the last screen actually disconnects.
    if (p.lostAt === undefined)
      throw Error("Lobby player has no disconnect time");
    return {
      token,
      id: p.id,
      joinKey: p.joinKey,
      name: p.rank.name,
      animal: p.rank.animal,
      team: p.team,
      lostAt: p.lostAt,
    };
  });
  const questionBox = g.questionBox.snapshot();
  const snapshot = {
    version: 1 as const,
    phase: g.phase,
    pin: g.pin,
    reportKey: g.reportKey,
    quiz: canonicalLobbyQuiz(
      JSON.parse(JSON.stringify(g.quiz)),
      g.untimed ? true : undefined,
    ),
    untimed: g.untimed,
    closed: g.closed,
    cheersOff: g.cheersOff,
    auto: g.auto,
    paused: g.paused,
    problem: g.problem,
    teamCount: g.teams?.length ?? 0,
    players,
    removed: [...g.removed],
    orphanIds: boxOrphans(questionBox, new Set(players.map(({ id }) => id))),
    questionBox,
  };
  readLobby(snapshot);
  close(room);
  return snapshot;
}

function restoreLobby(room: Room, input: unknown) {
  if (room.closed || room.current || room.pendingWork)
    throw Error("Room is not ready for handoff");
  const snapshot = readLobby(input);
  const quiz = canonicalLobbyQuiz(snapshot.quiz, snapshot.untimed);
  const players = new Map<string, Player>();
  for (const {
    id,
    token,
    name,
    animal,
    lostAt,
    joinKey,
    team,
  } of snapshot.players) {
    players.set(token, {
      id,
      rank: { name, score: 0, ...(animal && { animal }) },
      lostAt,
      joinKey,
      team,
      since: 0,
    });
  }
  const g: Session = {
    ...newLobby(room.runtime, quiz, snapshot.pin, snapshot.reportKey),
    untimed: snapshot.untimed,
    closed: snapshot.closed,
    cheersOff: snapshot.cheersOff,
    auto: snapshot.auto,
    paused: snapshot.paused,
    problem: snapshot.problem,
    teams: snapshot.teams,
    questionBox: snapshot.box,
    players,
    removed: new Set(snapshot.removed),
  };
  const lease = room.pinLeases?.reserve(snapshot.pin);
  if (room.pinLeases && (!lease || lease.pin !== snapshot.pin)) {
    lease?.release();
    throw Error("PIN unavailable");
  }
  room.revision++;
  room.current = g;
  room.releasePin = lease?.release;
  g.cover = coverOf(room, quiz);
}

export function createRoom(
  getQuiz: (id: string) => Quiz | undefined | Promise<Quiz | undefined>,
  save: LiveReportWriter,
  photos?: Photos,
  timings: Timings = { lockedMs: 1450, spotlightMs: 2400 },
  runtime: Runtime = localRuntime,
  // Trusted composition receives the middleware principal, never message data.
  hostAuthority: (principal: unknown) => boolean = (principal) =>
    isLocalHost(principal as Parameters<typeof isLocalHost>[0]),
  pinLeases?: PinLeases,
) {
  const room: Room = {
    revision: 0,
    pendingWork: 0,
    getQuiz,
    save,
    photos,
    timings,
    runtime,
    hostAuthority,
    pinLeases,
  };
  const shutdown = () => {
    room.closed = true;
    close(room);
  };
  // Process-internal handoff. Both rooms use the same time basis, and the
  // caller keeps snapshots private: they contain existing reconnect secrets.
  return {
    connect: (socket: RoomConnection) => connect(room, socket),
    admit: (socket: RoomConnection, body: Record<string, unknown>) =>
      admit(room, socket, body),
    shutdown,
    isIdle: () => !room.closed && !room.current && room.pendingWork === 0,
    takeLobbySnapshot: () => takeLobbySnapshot(room),
    restoreLobby: (snapshot: unknown) => restoreLobby(room, snapshot),
  };
}

export function games(io: Server, ...args: Parameters<typeof createRoom>) {
  const room = createRoom(...args);
  io.httpServer.once("close", room.shutdown);
  io.on("connection", room.connect);
  return room;
}
