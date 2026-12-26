import { useState, type ReactNode } from "react";
import { notePages } from "./notes.ts";
import { Pages } from "./Pages.tsx";
import type { Result } from "./types.ts";
import "./notes.css";

type Item = { text: string; name?: string; index: number };

function NoteCard({
  note: { text, name },
  disabled,
  hide,
}: {
  note: Item;
  disabled: boolean;
  hide?: (text: string) => void;
}) {
  const contents = (
    <>
      <span className="note-text">{text}</span>
      {name && <small>{name}</small>}
    </>
  );
  return (
    <li className="note">
      {hide ? (
        <button
          className="secondary"
          disabled={disabled}
          aria-label={"Hide " + text}
          onClick={() => hide(text)}
        >
          {contents}
        </button>
      ) : (
        contents
      )}
    </li>
  );
}

// What everyone wrote to an open question. The shared screen has pages, and the
// host can hide a note there. A phone scrolls through all of them.
export function Notes({
  results,
  answered,
  disabled,
  hide,
  children,
}: {
  results: Result[];
  // How many wrote something, hidden notes included.
  answered: number;
  disabled: boolean;
  hide?: (text: string) => void;
  // What stands beside the page buttons.
  children: ReactNode;
}) {
  const [wanted, setPage] = useState(0);
  const notes = results.map(({ answer, name }, index) => ({
    text: String(answer),
    name,
    index,
  }));
  const { large, pages } = hide
    ? notePages(notes)
    : { large: false, pages: [[notes]] };
  // Hiding notes can leave fewer pages than before.
  const page = Math.max(0, Math.min(wanted, pages.length - 1));
  const columns = notes.length ? pages[page] : [];
  const visible = columns.flat();
  return (
    <>
      <div className="row notes-bar">
        {children}
        {pages.length > 1 && (
          <Pages
            of="answers"
            page={page}
            setPage={setPage}
            first={visible[0].index + 1}
            last={visible.at(-1)!.index + 1}
            total={notes.length}
          />
        )}
      </div>
      {!answered && (
        <p className="no-notes">Nobody wrote anything this time.</p>
      )}
      <div className="notes" data-large={large || undefined}>
        {columns.map((column) => (
          <ul key={column[0].index}>
            {column.map((note) => (
              <NoteCard
                key={note.index}
                note={note}
                disabled={disabled}
                hide={hide}
              />
            ))}
          </ul>
        ))}
      </div>
    </>
  );
}
