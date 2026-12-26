import { Picture } from "./Picture.tsx";
import { useEffect, useState } from "react";
import { insertQuestions } from "./draft.ts";
import { kindNames } from "./quizDraft.ts";
import type { Quiz, QuizSummary } from "./types.ts";

type Props = {
  library: QuizSummary[];
  load: (id: string) => Promise<Quiz>;
  state: {
    draft: Quiz;
    index: number;
    edit: (patch: Partial<Quiz>) => void;
    setIndex: (index: number) => void;
    setPanel: (panel: null) => void;
    setError: (message: string) => void;
  };
};

export const otherQuizzes = (library: QuizSummary[], draft: Quiz) =>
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

// The chosen quiz with its photos. Only the latest choice counts.
function useChoice(id: string, load: Props["load"]) {
  const [found, show] = useState<{ id: string; quiz?: Quiz; error?: string }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    show(undefined);
    load(id).then(
      (quiz) => current && show({ id, quiz }),
      (e) => current && show({ id, error: (e as Error).message }),
    );
    return () => {
      current = false;
    };
  }, [id, attempt]);
  const { quiz, error } = found?.id === id ? found : {};
  return { quiz, error, retry: () => retry(attempt + 1) };
}

// Copies questions from another quiz into the draft, after the current one.
export function QuestionPicker({ library, load, state }: Props) {
  const { draft, index, edit, setIndex, setPanel, setError } = state;
  const quizzes = otherQuizzes(library, draft);
  const [id, choose] = useState(quizzes[0].id);
  const [ticked, tick] = useState<number[]>([]);
  const { quiz, error, retry } = useChoice(id, load);
  function add() {
    if (!quiz) return;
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
        value={id}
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
      {quiz ? (
        <Picks quiz={quiz} ticked={ticked} tick={tick} />
      ) : error ? (
        <p role="alert">
          {error}{" "}
          <button type="button" className="secondary" onClick={retry}>
            Retry
          </button>
        </p>
      ) : (
        <p role="status">Loading the quiz…</p>
      )}
      <button disabled={!quiz || !ticked.length} onClick={add}>
        {ticked.length > 1
          ? `Add ${ticked.length} questions`
          : "Add question to quiz"}
      </button>
    </section>
  );
}
