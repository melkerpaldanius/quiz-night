import { Photo } from "./Photo.tsx";
import type { DraftIssue } from "./draft.ts";
import type { Question } from "./types.ts";

type Props = {
  state: {
    q: Question;
    update: (patch: Partial<Question>) => void;
    feedback: (field: DraftIssue["field"]) => object;
    run: (task: string, action: () => Promise<void>) => Promise<void>;
  };
};

// What a title card says. It has no answers, timer or points to set.
export function CardFields({ state }: Props) {
  const { q, update, feedback, run } = state;
  return (
    <>
      <div className="qe-line">
        <textarea
          className="qe-prompt"
          aria-label="Heading"
          {...feedback("prompt")}
          rows={2}
          placeholder="Round 2: Music"
          maxLength={300}
          value={q.prompt}
          onChange={(e) => update({ prompt: e.target.value })}
        />
        <Photo
          run={run}
          label="Title card photo"
          value={q.image}
          change={(image) => update({ image })}
        />
      </div>
      <div className="qe-line">
        <textarea
          aria-label="Text"
          rows={3}
          placeholder="Text (optional)"
          maxLength={300}
          value={q.text ?? ""}
          onChange={(e) => update({ text: e.target.value })}
        />
      </div>
      <p>
        Stays on the shared screen until you go on. It gives no points and is
        not counted as a question.
      </p>
    </>
  );
}
