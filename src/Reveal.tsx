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
import { fastestMs, formatTime, isScored, place } from "./scoring.ts";
import type { Question, Rank, Result, State } from "./types.ts";
import "./reveal.css";

import { answerText } from "./answers.ts";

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

function praise(s: State, q: Question, mine: Result) {
  const elapsed = mine.elapsedMs;
  if (elapsed !== undefined) {
    const correct = s.results!.filter((v) => v.points > 0);
    if (correct.length > 1 && elapsed === fastestMs(correct))
      return correct.filter((v) => v.elapsedMs === elapsed).length > 1
        ? "Joint fastest!"
        : "Fastest correct!";
    if (elapsed >= q.seconds * 900) return "Just in time!";
    if (elapsed <= Math.min(2500, q.seconds * 200)) return "Lightning fast!";
  }
  if ((s.me?.streak ?? 0) >= 3) return "On a roll!";
  return (s.me?.movement ?? 0) > 0 ? "Moving up!" : "Nicely played!";
}

function BiggestClimb({ ranks }: { ranks: Rank[] }) {
  const biggest = ranks.reduce((max, r) => Math.max(max, r.movement ?? 0), 0);
  if (!biggest) return null;
  const movers = ranks.filter((r) => r.movement === biggest);
  return (
    <span>
      <ArrowUp />
      {movers.length === 1 ? movers[0].name : movers.length + " players"} ·{" "}
      {move(biggest)}
    </span>
  );
}

export function PersonalBadges({ me, mine }: { me: Rank; mine?: Result }) {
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
      {(me.streak ?? 0) > 1 && (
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
  return (
    <div className="round-badges">
      {best !== undefined && (
        <span>
          <Zap />
          Fastest ·{" "}
          {fastest.length === 1
            ? fastest[0].name
            : fastest.length + " tied"} · {formatTime(best)}
        </span>
      )}
      <BiggestClimb ranks={s.ranks} />
    </div>
  );
}

function OpenVote({ s, q }: { s: State; q: Question }) {
  const votes = s.results ?? [];
  let headline = "Votes are in!";
  if (!votes.length) headline = "No votes this time";
  else if (q.type === "rating") {
    const total = votes.reduce((sum, r) => sum + Number(r.answer[0]), 0);
    headline = (total / votes.length).toFixed(1) + " out of 5";
  } else if (q.type === "cloud") headline = "Your words are in!";
  else {
    const counts = q.options.map(
      (_, i) => votes.filter((r) => r.answer[0] === i).length,
    );
    const leaders = q.options.filter(
      (_, i) => counts[i] === Math.max(...counts),
    );
    if (leaders.length > 1) headline = "It’s a tie!";
    else if (leaders[0]?.text && leaders[0].text.length < 38)
      headline = leaders[0].text;
  }
  return (
    <>
      <p className="show-kicker">
        {q.type === "anonymous"
          ? "Anonymous poll"
          : q.type === "rating"
            ? "Room average"
            : q.type === "cloud"
              ? "Word cloud"
              : "Room vote"}
      </p>
      <h1>{headline}</h1>
      <p>
        {votes.length} {votes.length === 1 ? "response" : "responses"}
      </p>
    </>
  );
}

export function Reveal({ s, q }: { s: State; q: Question }) {
  const locked = s.phase === "locked",
    scored = isScored(q);
  const mine = s.me && s.results?.find((v) => v.name === s.me?.name);
  const right = s.results?.filter((v) => v.points > 0).length ?? 0;
  const players = s.participants ?? s.ranks.length;
  const won = scored && (s.me ? !!mine?.points : right > 0);
  const mood = locked
    ? "wait"
    : !scored
      ? "neutral"
      : won
        ? "happy"
        : mine
          ? "oops"
          : "neutral";
  const answer = answerText(q, q.correct);
  const snapshot =
    Array.isArray(q.correct) && q.correct.length === 1
      ? q.options[q.correct[0]]?.image
      : undefined;
  return (
    <section role="status" className={"reveal-stage mood-" + mood}>
      <div className="owl-wrap">
        <div className="stage-halo" />
        {locked ? (
          <div className="suspense" aria-hidden>
            <b>?</b>
            <b>?</b>
            <b>?</b>
          </div>
        ) : (
          won && (
            <div className="owl-sparks" aria-hidden>
              {Array.from({ length: 18 }, (_, i) => (
                <i
                  key={i}
                  style={
                    { "--a": i * 20 + "deg", "--i": i % 4 } as CSSProperties
                  }
                />
              ))}
            </div>
          )
        )}
        <Owl mood={mood} />
      </div>
      <div className="stage-copy">
        {locked ? (
          <>
            <h1>{scored ? "Answers locked!" : "Voting closed!"}</h1>
            <p>
              {s.count} of {players} answered
            </p>
            <div className="drum" aria-hidden>
              <i />
              <i />
              <i />
            </div>
          </>
        ) : !scored ? (
          <OpenVote s={s} q={q} />
        ) : s.me ? (
          <>
            <p className="show-kicker">
              {won
                ? praise(s, q, mine!)
                : mine
                  ? "Keep going!"
                  : s.index + 1 === s.total
                    ? "Round over"
                    : "Next one’s yours"}
            </p>
            <h1>{won ? "Correct!" : mine ? "Not quite!" : "No answer"}</h1>
            <div className="stage-points">
              {won ? (
                <Points value={mine!.points} />
              ) : (
                <span
                  className={
                    answer.length > 65
                      ? "right-answer long-answer"
                      : "right-answer"
                  }
                >
                  <Check />
                  <span className="answer-words">{answer}</span>
                </span>
              )}
            </div>
            <PersonalBadges me={s.me} mine={mine} />
            {s.ranks.length > 1 && (
              <p className="place-caption">
                #{place(s.ranks, s.me.score)} of {s.ranks.length}
              </p>
            )}
          </>
        ) : (
          <>
            <p className="show-kicker">
              {q.type === "order"
                ? "Correct order"
                : q.type === "multi"
                  ? "Correct choices"
                  : "Correct answer"}
            </p>
            <h1 className={answer.length > 24 ? "long-answer" : ""}>
              {snapshot && <img src={snapshot} alt="" />}
              {answer}
            </h1>
            <p>
              {!s.count
                ? "No answers this time"
                : right === players && players > 1
                  ? "Everyone got it!"
                  : right === 0
                    ? "That was a tough one!"
                    : right + " of " + players + " got it right"}
            </p>
            <RoomKudos s={s} />
          </>
        )}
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
        <h2>Answer received</h2>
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
