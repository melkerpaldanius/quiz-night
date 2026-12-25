import { useEffect, useRef, useState } from "react";
import { Check, Maximize, Minimize, Pause, Play, Plus, X } from "lucide-react";
import { typedAnswers } from "./award.ts";
import type { Rank, Result } from "./types.ts";

// What a host can do beside asking the next question. Phones get none of it.

type EndGameProps = {
  // Results are up, so the evening can end with a podium and a report.
  counted: boolean;
  disabled: boolean;
  podium: () => void;
  close: () => void;
};

export function EndGame({ counted, disabled, podium, close }: EndGameProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  function end() {
    if (counted) dialog.current?.showModal();
    else if (confirm("Close the game for everyone?")) close();
  }
  return (
    <>
      <button className="secondary" onClick={end} disabled={disabled}>
        End game
      </button>
      {counted && (
        <dialog ref={dialog} className="end-game" aria-label="End the game">
          <form method="dialog">
            <h2>End the game here?</h2>
            <p>The podium shows the scores so far and saves the report.</p>
            <button autoFocus onClick={podium}>
              Show podium
            </button>
            <button className="secondary" onClick={close}>
              Close without saving
            </button>
            <button className="secondary">Keep playing</button>
          </form>
        </dialog>
      )}
    </>
  );
}

// The names in the lobby. Select one to remove a player who joined twice, left
// or picked a name that is not for this party.
export function RemovableNames({
  ranks,
  disabled,
  remove,
}: {
  ranks: Rank[];
  disabled: boolean;
  remove: (name: string) => void;
}) {
  return ranks.map(({ name }) => (
    <span key={name}>
      <button
        className="secondary"
        aria-label={"Remove " + name}
        title={"Remove " + name}
        disabled={disabled}
        onClick={() => {
          if (confirm(`Remove ${name}? They can join again with a new name.`))
            remove(name);
        }}
      >
        {name}
        <X aria-hidden size="0.8em" strokeWidth={3} />
      </button>
    </span>
  ));
}

// Everything the players typed. No list of spellings covers what a room can
// agree on, so a host can select a wrong answer to let it count.
export function TypedAnswers({
  results,
  approved,
  disabled,
  approve,
}: {
  results: Result[];
  approved?: string[];
  disabled: boolean;
  approve: (answer: string, approved: boolean) => void;
}) {
  const answers = typedAnswers(results, approved);
  return (
    <>
      {answers.some(({ verdict }) => verdict !== "right") && (
        <p className="approve-hint">
          Select an answer to count it as right, or again to undo.
        </p>
      )}
      <div className="live-cloud typed-answers">
        {answers.map(({ word, count, verdict }) => {
          const text = `${word} ×${count}`;
          const Icon = verdict === "wrong" ? Plus : Check;
          const chip = (
            <>
              <Icon aria-hidden size="0.9em" strokeWidth={3} />
              {text}
            </>
          );
          return (
            <span key={word} data-verdict={verdict}>
              {verdict === "right" ? (
                chip
              ) : (
                <button
                  className="secondary"
                  aria-label={text + ", count as right"}
                  aria-pressed={verdict === "approved"}
                  disabled={disabled}
                  onClick={() => approve(word, verdict === "wrong")}
                >
                  {chip}
                </button>
              )}
            </span>
          );
        })}
      </div>
    </>
  );
}

export function Door({
  closed,
  disabled,
  change,
}: {
  closed?: boolean;
  disabled: boolean;
  change: (closed: boolean) => void;
}) {
  return (
    <label className="door">
      <input
        type="checkbox"
        checked={!closed}
        disabled={disabled}
        onChange={(e) => change(!e.target.checked)}
      />
      New players can join
    </label>
  );
}

// Hides the browser around the quiz. Not every browser can, such as Safari on
// an iPhone, and then there is no button.
export function FullScreen() {
  const [full, set] = useState(() => !!document.fullscreenElement);
  // Someone can also leave with Esc.
  useEffect(() => {
    const follow = () => set(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", follow);
    return () => document.removeEventListener("fullscreenchange", follow);
  }, []);
  if (!document.fullscreenEnabled) return null;
  function toggle() {
    const change = full
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    // The browser may refuse, and then nothing changes on the screen either.
    change.catch(() => {});
  }
  return (
    <button
      className="secondary"
      aria-label={full ? "Leave full screen" : "Full screen"}
      title={full ? "Leave full screen" : "Full screen"}
      onClick={toggle}
    >
      {full ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
    </button>
  );
}

// Chosen in the lobby by a host who plays along and stays on the sofa.
export function Pace({
  seconds = 0,
  disabled,
  change,
}: {
  seconds?: number;
  disabled: boolean;
  change: (seconds: number) => void;
}) {
  return (
    <label className="pace">
      Next question
      <select
        value={seconds}
        disabled={disabled}
        onChange={(e) => change(Number(e.target.value))}
      >
        <option value={0}>When I press the button</option>
        {[5, 10, 15, 20, 30, 60].map((n) => (
          <option key={n} value={n}>
            By itself after {n} seconds
          </option>
        ))}
      </select>
    </label>
  );
}

export function PauseGame({
  paused,
  disabled,
  change,
}: {
  paused?: boolean;
  disabled: boolean;
  change: (paused: boolean) => void;
}) {
  const Icon = paused ? Play : Pause;
  return (
    <button
      className="secondary"
      disabled={disabled}
      onClick={() => change(!paused)}
    >
      <Icon size={18} aria-hidden />
      {paused ? "Continue" : "Pause"}
    </button>
  );
}
