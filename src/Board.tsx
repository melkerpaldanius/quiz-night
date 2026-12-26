import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Trophy,
  ArrowUp,
  ArrowDown,
  Minus,
} from "lucide-react";
import type { Rank } from "./types.ts";
import { Critter } from "./Critter.tsx";
import { place } from "./scoring.ts";
import { nameParts } from "./text.ts";

function RankName({ name, phone }: { name: string; phone: boolean }) {
  const [start, end] = nameParts(name);
  if (phone || !end) return <span title={name}>{name}</span>;
  // Leave room for the end. An emoji is as wide as a wide letter, however long.
  const width = [...new Intl.Segmenter().segment(end)].length * 1.1;
  return (
    <span title={name}>
      <span style={{ maxWidth: `calc(100% - ${width}em)` }}>{start}</span>
      {end}
    </span>
  );
}

function Movement({ change }: { change?: number }) {
  if (change === undefined) return null;
  const count = Math.abs(change);
  const direction = change > 0 ? "Up" : change < 0 ? "Down" : "Still";
  const label =
    change === 0
      ? "No change"
      : direction + " " + count + (count === 1 ? " place" : " places");
  const Icon = change > 0 ? ArrowUp : change < 0 ? ArrowDown : Minus;
  return (
    <i
      className="rank-change"
      data-direction={direction}
      data-count={count || ""}
      role="img"
      aria-label={label}
      title={label}
    >
      <Icon aria-hidden size="1em" strokeWidth={3} />
    </i>
  );
}

function Confetti() {
  return (
    <div className="board-confetti" aria-hidden>
      {Array.from({ length: 26 }, (_, i) => (
        <i
          key={i}
          style={
            {
              left: ((i * 37) % 100) + "%",
              animationDelay: 0.68 + (i % 7) * 0.075 + "s",
              "--drift": ((i * 17) % 24) - 12 + "vw",
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

function animateRank(
  row: HTMLLIElement,
  x: number,
  y: number,
  wasVisible: boolean,
) {
  const change = Number(row.dataset.movement);
  if (wasVisible && !x && !y && !change) return;
  const highlight = change
    ? {
        backgroundColor: change > 0 ? "var(--mint)" : "var(--coral)",
        color: "var(--ink)",
      }
    : {};
  return row.animate(
    [
      {
        transform: "translate(" + x + "px," + y + "px)",
        opacity: wasVisible ? 1 : 0,
      },
      {
        offset: 0.57,
        ...highlight,
        transform:
          "translate(" + x * 0.32 + "px," + y * 0.32 + "px) scale(.96)",
      },
      { transform: "translate(0,0)" },
    ],
    {
      duration: 1100,
      delay: 250,
      easing: "cubic-bezier(.3,0,.2,1)",
      fill: "backwards",
    },
  );
}

function useRankMotion(previousOrder: string[] | undefined, offset: number) {
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const board = list.current;
    if (
      !board ||
      !previousOrder ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    // Measure both columns before moving any rows. Tied players have distinct slots.
    const rows = Array.from(board.querySelectorAll("li"));
    const slots = rows.map((row) => row.getBoundingClientRect());
    const origins = rows.map((row) =>
      previousOrder.indexOf(row.dataset.player!),
    );
    // Single-column phone rows can wrap. Stack their actual heights in the old order.
    const starts = slots.map((slot) => slot.top);
    if (slots.length > 1 && slots[0].left === slots[slots.length - 1].left) {
      for (let i = 1; i < slots.length; i++) {
        const previous = origins.indexOf(offset + i - 1);
        starts[i] =
          starts[i - 1] + (slots[previous]?.height ?? slots[i - 1].height);
      }
    }
    const animations: Animation[] = [];
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      animations.forEach((animation) => animation.play());
    });
    rows.forEach((row, i) => {
      const from = origins[i] - offset;
      const start = slots[from],
        end = slots[i];
      const x = start ? start.left - end.left : 0;
      const y = start
        ? starts[from] - end.top
        : origins[i] < 0
          ? 0
          : Math.sign(from - i) * end.height;
      const animation = animateRank(row, x, y, !!start);
      if (!animation) return;
      animation.pause();
      animations.push(animation);
    });
    observer.observe(board);
    return () => {
      observer.disconnect();
      animations.forEach((a) => a.cancel());
    };
  }, [previousOrder, offset]);
  return list;
}

function Podium({ ranks }: { ranks: Rank[] }) {
  return (
    <>
      <Confetti />
      <div className="live-podium">
        {ranks.slice(0, 3).map(({ name, score, movement, animal }) => {
          const position = place(ranks, score);
          return (
            <div key={name} data-place={position}>
              {position === 1 && <Trophy />}
              <Critter animal={animal} />
              <strong title={name}>{name}</strong>
              <span className="podium-score">
                {score.toLocaleString()}
                <Movement change={movement} />
              </span>
              <b>{position}</b>
            </div>
          );
        })}
      </div>
    </>
  );
}

function StandingsPages({
  page,
  setPage,
  first,
  last,
  total,
}: {
  page: number;
  setPage: (page: number) => void;
  first: number;
  last: number;
  total: number;
}) {
  return (
    <nav className="standings-pages" aria-label="Standings">
      <button
        className="secondary"
        aria-label="Previous standings"
        disabled={!page}
        onClick={() => setPage(page - 1)}
      >
        <ArrowLeft size={18} />
      </button>
      <span>
        {first}–{last} of {total}
      </span>
      <button
        className="secondary"
        aria-label="Next standings"
        disabled={last >= total}
        onClick={() => setPage(page + 1)}
      >
        <ArrowRight size={18} />
      </button>
    </nav>
  );
}

function Standing({
  rank,
  position,
  me,
  winner,
}: {
  rank: Rank;
  position: number;
  me?: Rank;
  winner: boolean;
}) {
  const { name, movement, score, animal } = rank;
  return (
    <li
      data-player={name}
      data-movement={movement}
      value={position}
      className={name === me?.name ? "mine" : undefined}
    >
      {winner && (
        <Trophy className="co-winner" size="1em" aria-label="Joint winner" />
      )}
      <Critter animal={animal} />
      <RankName name={name} phone={!!me} />
      <Movement change={movement} />
      <strong>{score.toLocaleString()}</strong>
    </li>
  );
}

export function Board({
  ranks,
  finished,
  previousOrder,
  me,
}: {
  ranks: Rank[];
  finished: boolean;
  previousOrder?: string[];
  me?: Rank;
}) {
  const pageSize = me ? 10 : 20;
  const index = me ? ranks.findIndex((r) => r.name === me.name) : 0;
  const home = Math.floor(Math.max(0, index) / pageSize);
  const [page, setPage] = useState(home);
  // An approved answer can move the player to another page.
  useEffect(() => setPage(home), [home]);
  const offset = Math.max(finished ? 3 : 0, page * pageSize);
  const visible = ranks.slice(offset, (page + 1) * pageSize);
  const list = useRankMotion(previousOrder, offset);
  const dense = !me && ranks.length > 10;
  return (
    <div className={"live-board" + (dense ? " dense" : "")}>
      {finished && <Podium ranks={ranks} />}
      {ranks.length > pageSize && (
        <StandingsPages
          page={page}
          setPage={setPage}
          first={offset + 1}
          last={offset + visible.length}
          total={ranks.length}
        />
      )}
      {!!visible.length && (
        <ol
          ref={list}
          className={visible.length > 10 ? "columns" : undefined}
          style={
            { "--rows": Math.ceil(visible.length / 2) } as React.CSSProperties
          }
        >
          {visible.map((rank) => (
            <Standing
              key={rank.name}
              rank={rank}
              position={place(ranks, rank.score)}
              me={me}
              winner={finished && rank.score === ranks[0].score}
            />
          ))}
        </ol>
      )}
    </div>
  );
}
