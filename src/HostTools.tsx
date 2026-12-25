import { useRef } from "react";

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
