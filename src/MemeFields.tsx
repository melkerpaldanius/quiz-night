import { useState, type CSSProperties } from "react";
import { memeMotions } from "./meme.ts";
import { Meme } from "./Meme.tsx";
import { Photo } from "./Photo.tsx";
import type { DraftIssue } from "./draft.ts";
import type { Meme as MemeData, Motion, Question, Quiz } from "./types.ts";

type Props = {
  state: {
    q: Question;
    draft: Quiz;
    issue: DraftIssue | null;
    update: (patch: Partial<Question>) => void;
    run: (task: string, action: () => Promise<void>) => Promise<void>;
  };
};

// Optional, so a question starts with a single button.
export function MemeFields({ state }: Props) {
  const { q, draft, update } = state;
  const { meme } = q;
  if (!meme)
    return (
      <button
        className="secondary qe-add-meme"
        onClick={() => update({ meme: { text: "", motion: "glide" } })}
      >
        Add meme
      </button>
    );
  return (
    <section className="qe-meme" aria-label="Meme">
      <strong>Meme</strong>
      <MemeInputs state={state} meme={meme} />
      <small>
        Moves across the shared screen when the results are up. Phones never
        show it.
      </small>
      <MemePreview
        meme={meme}
        theme={draft.theme}
        remove={() => update({ meme: undefined })}
      />
    </section>
  );
}

function MemeInputs({ state, meme }: Props & { meme: MemeData }) {
  const { issue, update, run } = state;
  const change = (patch: Partial<MemeData>) =>
    update({ meme: { ...meme, ...patch } });
  return (
    <div className="qe-line">
      <Photo
        run={run}
        label="Meme photo"
        invalid={issue?.field === "meme-photo"}
        value={meme.image}
        change={(image) => change({ image })}
      />
      <input
        type="text"
        aria-label="Meme quote"
        placeholder="Quote (optional)"
        maxLength={120}
        value={meme.text}
        onChange={(e) => change({ text: e.target.value })}
      />
      <select
        aria-label="Meme movement"
        value={meme.motion}
        onChange={(e) => change({ motion: e.target.value as Motion })}
      >
        {Object.entries(memeMotions).map(([motion, name]) => (
          <option key={motion} value={motion}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}

function MemePreview({
  meme,
  theme,
  remove,
}: {
  meme: MemeData;
  theme: string;
  remove: () => void;
}) {
  const [plays, play] = useState(0);
  return (
    <>
      {meme.image && (
        <div
          className="qe-meme-preview"
          style={{ "--stage": theme } as CSSProperties}
        >
          <Meme key={[plays, meme.motion, meme.image].join()} meme={meme} />
        </div>
      )}
      <div className="row">
        {meme.image && (
          <button className="secondary" onClick={() => play(plays + 1)}>
            Play preview
          </button>
        )}
        <button className="secondary" onClick={remove}>
          Remove meme
        </button>
      </div>
    </>
  );
}
