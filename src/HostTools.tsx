import { useRef } from "react";
import { X } from "lucide-react";
import type { Rank } from "./types.ts";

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
