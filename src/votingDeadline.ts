type Voter = { vote?: unknown; away?: boolean; lostAt?: number };
type Voting = {
  untimed?: boolean;
  auto?: number | boolean;
  deadline: number;
  openedAt: number;
  answeredAt?: number;
  players: Iterable<Voter>;
};

// The caller supplies the room snapshot and timing policy. Scheduling remains
// with the runtime, so this decision can be replayed without a clock or socket.
export function votingDeadline(
  game: Voting,
  {
    allInMs = 1200,
    lostMs = 60_000,
  }: { allInMs?: number; lostMs?: number } = {},
) {
  const timeUp = game.untimed ? Infinity : game.deadline;
  if (game.answeredAt === undefined || !(game.untimed || game.auto))
    return timeUp;
  let end = game.answeredAt + allInMs;
  for (const { vote, away, lostAt } of game.players) {
    if (vote || away) continue;
    if (!game.untimed || lostAt === undefined) return timeUp;
    end = Math.max(end, Math.max(lostAt, game.openedAt) + lostMs);
  }
  return Math.min(end, timeUp);
}

export function canVote(
  state: { phase: string; index: number; deadline: number; untimed?: boolean },
  index: unknown,
  now: number,
  alreadyVoted: boolean,
): "accept" | "closed" | "duplicate" {
  if (
    state.phase !== "question" ||
    index !== state.index ||
    (!state.untimed && now >= state.deadline)
  )
    return "closed";
  return alreadyVoted ? "duplicate" : "accept";
}

export function awayAtLock(
  voter: Voter,
  openedAt: number,
  now: number,
  lostMs: number,
): boolean {
  return (
    !voter.vote &&
    voter.lostAt !== undefined &&
    (voter.lostAt <= openedAt || now - voter.lostAt >= lostMs)
  );
}

export function automaticDelay(
  game: {
    auto?: number;
    hasScreen: boolean;
    phase: string;
    paused?: boolean;
    mediaSeconds: number;
  },
  loadingMs = 20_000,
): number | undefined {
  if (!game.auto || !game.hasScreen) return;
  if (game.phase === "loading") return loadingMs;
  if (game.paused) return;
  return Math.round(1000 * Math.max(game.auto, game.mediaSeconds));
}
