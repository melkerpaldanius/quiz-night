import { useEffect, useRef, useState } from "react";
import {
  Contrast,
  Check,
  Maximize,
  Minimize,
  Pause,
  Play,
  Plus,
  X,
} from "lucide-react";
import { typedAnswers } from "./award.ts";
import { Critter } from "./Critter.tsx";
import { SteadyButton } from "./SteadyButton.tsx";
import type { Rank, Result } from "./types.ts";

// What a host can do beside asking the next question. Phones get none of it.

type EndGameProps = {
  // Results are up, so the evening can end with a podium and a report.
  counted: boolean;
  disabled: boolean;
  podium: () => void;
  close: () => void;
  // Stops and starts the countdown of a game that moves on by itself.
  hold?: (paused: boolean) => void;
};

export function EndGame(props: EndGameProps) {
  const { counted, disabled, podium, close, hold } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const letGo = useRef<() => void>(undefined);
  function end() {
    if (!counted) {
      if (confirm("Close the game for everyone?")) close();
      return;
    }
    // The next question would take the choice away from the host.
    hold?.(true);
    letGo.current = hold && (() => hold(false));
    dialog.current?.showModal();
  }
  function goOn() {
    letGo.current?.();
    letGo.current = undefined;
  }
  function choose(action: () => void) {
    letGo.current = undefined;
    action();
  }
  // Another host can move on as well, and then the dialog is gone.
  useEffect(() => {
    if (!counted) goOn();
  }, [counted]);
  return (
    <>
      <button className="secondary" onClick={end} disabled={disabled}>
        End game
      </button>
      {counted && (
        <dialog
          ref={dialog}
          className="end-game"
          aria-label="End the game"
          onClose={goOn}
        >
          <form method="dialog">
            <h2>End the game here?</h2>
            <p>The podium shows the scores so far and saves the report.</p>
            <button autoFocus onClick={() => choose(podium)}>
              Show podium
            </button>
            <button className="secondary" onClick={() => choose(close)}>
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
  return ranks.map(({ name, animal }) => (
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
        <Critter animal={animal} />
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
                <SteadyButton
                  className="secondary"
                  aria-label={text + ", count as right"}
                  aria-pressed={verdict === "approved"}
                  waiting={disabled}
                  screen={verdict}
                  onClick={() => approve(word, verdict === "wrong")}
                >
                  {chip}
                </SteadyButton>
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
    <SteadyButton
      className="secondary"
      waiting={disabled}
      screen={String(!!paused)}
      onClick={() => change(!paused)}
    >
      <Icon size={18} aria-hidden />
      {paused ? "Continue" : "Pause"}
    </SteadyButton>
  );
}

const contrastKey = "host-high-contrast";

export function useContrast(host: boolean) {
  const [media] = useState(() => matchMedia("(prefers-contrast: more)"));
  const [automatic, setAutomatic] = useState(media.matches);
  const [override, setOverride] = useState(() => {
    try {
      const value = localStorage.getItem(contrastKey);
      if (value === "true" || value === "false") return value === "true";
    } catch {
      // Storage may be blocked. Fall back to the device preference.
    }
  });
  useEffect(() => {
    const changed = () => setAutomatic(media.matches);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, [media]);
  const high = host ? (override ?? automatic) : automatic;
  function toggle() {
    const next = high === automatic ? !high : undefined;
    setOverride(next);
    try {
      if (next === undefined) localStorage.removeItem(contrastKey);
      else localStorage.setItem(contrastKey, String(next));
    } catch {
      // Keep the choice for this game.
    }
  }
  return { high, toggle };
}

export function HighContrast({ high, toggle }: ReturnType<typeof useContrast>) {
  return (
    <button
      className="secondary contrast"
      aria-label="High contrast"
      title="High contrast"
      aria-pressed={high}
      onClick={toggle}
    >
      <Contrast />
    </button>
  );
}
