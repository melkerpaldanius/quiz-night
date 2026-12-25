import { Picture } from "./Picture.tsx";
import { useState } from "react";
import { insertQuestions } from "./draft.ts";
import { kindNames } from "./quiz.ts";
import type { Quiz } from "./types.ts";

type Props = {
  library: Quiz[];
  state: {
    draft: Quiz;
    index: number;
    edit: (patch: Partial<Quiz>) => void;
    setIndex: (index: number) => void;
    setPanel: (panel: null) => void;
    setError: (message: string) => void;
  };
};

export const otherQuizzes = (library: Quiz[], draft: Quiz) =>
  library.filter(({ id }) => id !== draft.id);

function Picks({
  quiz,
  ticked,
  tick,
}: {
  quiz: Quiz;
  ticked: number[];
  tick: (ticked: number[]) => void;
}) {
  const others = (i: number) => ticked.filter((n) => n !== i);
  return (
    <div className="qe-picks">
      {quiz.questions.map((q, i) => (
        <label key={i}>
          <input
            type="checkbox"
            checked={ticked.includes(i)}
            onChange={(e) =>
              tick(e.target.checked ? [...ticked, i] : others(i))
            }
          />
          {q.image && <Picture src={q.image} alt="" />}
          <span>
            {q.prompt} <small>{kindNames[q.type]}</small>
          </span>
        </label>
      ))}
    </div>
  );
}

// Copies questions from another quiz into the draft, after the current one.
export function QuestionPicker({ library, state }: Props) {
  const { draft, index, edit, setIndex, setPanel, setError } = state;
  const quizzes = otherQuizzes(library, draft);
  const [id, choose] = useState(quizzes[0].id);
  const [ticked, tick] = useState<number[]>([]);
  const quiz = quizzes.find((q) => q.id === id) ?? quizzes[0];
  function add() {
    const picked = quiz.questions.filter((_, i) => ticked.includes(i));
    try {
      const questions = insertQuestions(draft, index, picked);
      edit({ questions });
      // The first new one. An untouched draft was replaced.
      setIndex(questions.length === picked.length ? 0 : index + 1);
      setPanel(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section className="qe-panel" aria-label="Add from another quiz">
      <select
        aria-label="Quiz to add from"
        value={quiz.id}
        onChange={(e) => {
          choose(e.target.value);
          tick([]);
        }}
      >
        {quizzes.map(({ id, title }) => (
          <option key={id} value={id}>
            {title}
          </option>
        ))}
      </select>
      <Picks quiz={quiz} ticked={ticked} tick={tick} />
      <button disabled={!ticked.length} onClick={add}>
        {ticked.length > 1
          ? `Add ${ticked.length} questions`
          : "Add question to quiz"}
      </button>
    </section>
  );
}
