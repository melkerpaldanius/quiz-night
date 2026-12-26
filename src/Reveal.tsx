import { useState, useEffect, type CSSProperties } from "react";
import {
  ArrowUp,
  ArrowDown,
  Check,
  X,
  Flame,
  LockKeyhole,
  Timer,
  Zap,
} from "lucide-react";
import {
  awardsPoints,
  fastestMs,
  formatTime,
  isScored,
  place,
} from "./scoring.ts";
import type { Question, Rank, Result, State } from "./types.ts";
import "./reveal.css";

import { Picture } from "./Picture.tsx";
import { SpotResult } from "./Spot.tsx";
import { answerText } from "./answers.ts";
import { questionNumber } from "./cards.ts";
import { isClosest } from "./closest.ts";
import {
  closestVerdict,
  openHeadline,
  playerVerdict,
  popularCount,
  popularHeadline,
  roomVerdict,
} from "./verdicts.ts";

import { Critter } from "./Critter.tsx";
import { Owl } from "./Owl.tsx";

function Points({ value }: { value: number }) {
  const [shown, set] = useState(() =>
    matchMedia("(prefers-reduced-motion: reduce)").matches ? value : 0,
  );
  useEffect(() => {
    if (!value || matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
    const start = performance.now();
    let id = 0;
    function tick(now: number) {
      const t = Math.max(0, Math.min(1, (now - start) / 550));
      set(Math.round(value * (1 - (1 - t) ** 3)));
      if (t < 1) id = requestAnimationFrame(tick);
    }
    tick(start);
    return () => cancelAnimationFrame(id);
  }, [value]);
  return (
    <span>
      <span className="visually-hidden">+{value} points</span>
      <span aria-hidden>+{shown.toLocaleString()} points</span>
    </span>
  );
}

function move(amount: number) {
  return (
    (amount > 0 ? "Up " : "Down ") +
    Math.abs(amount) +
    (Math.abs(amount) === 1 ? " place" : " places")
  );
}

function BiggestClimb({ ranks }: { ranks: Rank[] }) {
  const biggest = ranks.reduce((max, r) => Math.max(max, r.movement ?? 0), 0);
  if (!biggest) return null;
  const movers = ranks.filter((r) => r.movement === biggest);
  return (
    <span>
      <ArrowUp />
      {movers.length === 1 ? (
        <>
          <Critter animal={movers[0].animal} />
          {movers[0].name}
        </>
      ) : (
        movers.length + " players"
      )}{" "}
      · {move(biggest)}
    </span>
  );
}

export function PersonalBadges({
  me,
  mine,
  streaks,
}: {
  me: Rank;
  mine?: Result;
  streaks: boolean;
}) {
  const change = me.movement;
  return (
    <div className="round-badges">
      {mine?.elapsedMs !== undefined && (
        <span>
          <Timer />
          {formatTime(mine.elapsedMs)}
        </span>
      )}
      {!!change && (
        <span className={change > 0 ? "gain" : "loss"}>
          {change > 0 ? <ArrowUp /> : <ArrowDown />}
          {move(change)}
        </span>
      )}
      {streaks && (me.streak ?? 0) > 1 && (
        <span className="streak">
          <Flame />
          {me.streak} in a row
        </span>
      )}
    </div>
  );
}

function RoomKudos({ s }: { s: State }) {
  const votes = s.results ?? [];
  const best = fastestMs(votes);
  const fastest = votes.filter((v) => v.points && v.elapsedMs === best);
  const winner = s.ranks.find(({ name }) => name === fastest[0]?.name);
  return (
    <div className="round-badges">
      {best !== undefined && (
        <span>
          <Zap />
          Fastest ·{" "}
          {fastest.length === 1 && <Critter animal={winner?.animal} />}
          {fastest.length === 1
            ? fastest[0].name
            : fastest.length + " tied"} · {formatTime(best)}
        </span>
      )}
      <BiggestClimb ranks={s.ranks} />
    </div>
  );
}

const voteNames: Partial<Record<Question["type"], string>> = {
  anonymous: "Anonymous poll",
  rating: "Room average",
  ratings: "Top rated",
  cloud: "Word cloud",
  favorites: "The room’s favorite",
  ends: "Between two ends",
  open: "Open answers",
};

function OpenVote({ s, q }: { s: State; q: Question }) {
  const votes = s.results ?? [];
  return (
    <>
      <p className="show-kicker">{voteNames[q.type] ?? "Room vote"}</p>
      <h1>{openHeadline(q, votes)}</h1>
      <p>
        {votes.length} {votes.length === 1 ? "response" : "responses"}
      </p>
    </>
  );
}

function Locked({ s, q }: { s: State; q: Question }) {
  return (
    <>
      <h1>
        {isScored(q)
          ? "Answers locked!"
          : isClosest(q)
            ? "Guesses locked!"
            : "Voting closed!"}
      </h1>
      <p>
        {s.count} of {s.participants ?? s.ranks.length} answered
      </p>
      <div className="drum" aria-hidden>
        <i />
        <i />
        <i />
      </div>
    </>
  );
}

// What a player sees on their own phone.
function PhoneVerdict({
  s,
  q,
  me,
  mine,
}: {
  s: State;
  q: Question;
  me: Rank;
  mine?: Result;
}) {
  const won = !!mine?.points;
  // The photo shows the right spot better than words.
  const answer = q.type !== "spot" && answerText(q, q.correct);
  const { kicker, title } = playerVerdict(s, q, mine);
  return (
    <>
      <p className="show-kicker">{kicker}</p>
      <h1>{title}</h1>
      <div className="stage-points">
        {won ? (
          <Points value={mine.points} />
        ) : answer ? (
          <span
            className={
              answer.length > 65 ? "right-answer long-answer" : "right-answer"
            }
          >
            <Check />
            <span className="answer-words">{answer}</span>
          </span>
        ) : null}
      </div>
      <PersonalBadges me={me} mine={mine} streaks={isScored(q)} />
      {s.ranks.length > 1 && !s.secret && (
        <p className="place-caption">
          #{place(s.ranks, me.score)} of {s.ranks.length}
        </p>
      )}
    </>
  );
}

const keyNames: Partial<Record<Question["type"], string>> = {
  order: "Correct order",
  multi: "Correct choices",
};
const keyHeadline = (q: Question) => ({
  kicker: keyNames[q.type] ?? "Correct answer",
  title: q.type === "spot" ? "Right here!" : answerText(q, q.correct),
});

// What everyone sees on the shared screen.
function RoomResult({ s, q, right }: { s: State; q: Question; right: number }) {
  const players = s.participants ?? s.ranks.length;
  const popular = q.type === "popular";
  const { kicker, title } = popular ? popularHeadline(q) : keyHeadline(q);
  const snapshot =
    Array.isArray(q.correct) && q.correct.length === 1
      ? q.options[q.correct[0]]?.image
      : undefined;
  return (
    <>
      <p className="show-kicker">{kicker}</p>
      <h1 className={title.length > 24 ? "long-answer" : ""}>
        {snapshot && <Picture src={snapshot} alt="" />}
        {title}
      </h1>
      <p>
        {popular
          ? popularCount(s.results ?? [], players)
          : isClosest(q)
            ? closestVerdict(q, s.results ?? [])
            : roomVerdict(s.count, right, players)}
      </p>
      <RoomKudos s={s} />
    </>
  );
}

function Sparks() {
  return (
    <div className="owl-sparks" aria-hidden>
      {Array.from({ length: 18 }, (_, i) => (
        <i
          key={i}
          style={{ "--a": i * 20 + "deg", "--i": i % 4 } as CSSProperties}
        />
      ))}
    </div>
  );
}

export function Reveal({ s, q }: { s: State; q: Question }) {
  const locked = s.phase === "locked";
  const scored = awardsPoints(q);
  const mine = s.me && s.results?.find((v) => v.name === s.me?.name);
  const right = s.results?.filter((v) => v.points > 0).length ?? 0;
  const won = scored && (s.me ? !!mine?.points : right > 0);
  const mood = locked
    ? "wait"
    : won
      ? "happy"
      : scored && mine
        ? "oops"
        : "neutral";
  let copy = <RoomResult s={s} q={q} right={right} />;
  if (locked) copy = <Locked s={s} q={q} />;
  else if (!scored) copy = <OpenVote s={s} q={q} />;
  else if (s.me) copy = <PhoneVerdict s={s} q={q} me={s.me} mine={mine} />;
  return (
    <section role="status" className={"reveal-stage mood-" + mood}>
      <div className="owl-wrap">
        <div className="stage-halo" />
        {locked && (
          <div className="suspense" aria-hidden>
            <b>?</b>
            <b>?</b>
            <b>?</b>
          </div>
        )}
        {!locked && won && <Sparks />}
        {!locked && q.type === "spot" ? (
          <SpotResult s={s} q={q} />
        ) : !locked && q.image && q.stepPhoto ? (
          <Picture className="sharp-photo" src={q.image} alt="Question" />
        ) : (
          <Owl mood={mood} />
        )}
      </div>
      <div className="stage-copy">{copy}</div>
    </section>
  );
}

// Before the question, so that everyone knows what is at stake.
export function GoldenAnnouncement({ s }: { s: State }) {
  return (
    <section role="status" className="reveal-stage golden-stage mood-happy">
      <div className="owl-wrap">
        <div className="stage-halo" />
        <Sparks />
        <Owl mood="happy" />
      </div>
      <div className="stage-copy">
        <p className="show-kicker">Golden question</p>
        <h1>Worth twice as much!</h1>
        <p>
          Question {questionNumber(s)} of {s.total}
        </p>
      </div>
    </section>
  );
}

export function Receipt({ s, q }: { s: State; q: Question }) {
  const verdict = isScored(q) ? s.myCorrect : undefined;
  const Icon = verdict === undefined ? LockKeyhole : verdict ? Check : X;
  return (
    <div className="receipt" role="status" data-correct={verdict}>
      <div className="receipt-icon">
        <Icon aria-hidden strokeWidth={3} />
      </div>
      {verdict === undefined ? (
        <h2>
          {q.type === "popular" ? "Vote" : isClosest(q) ? "Guess" : "Answer"}{" "}
          received
        </h2>
      ) : (
        <>
          <h2>{verdict ? "Correct!" : "Not quite!"}</h2>
          <small>Answer received</small>
        </>
      )}
      <p>Waiting for the reveal…</p>
    </div>
  );
}
