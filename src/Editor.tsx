import React, { useLayoutEffect, useState, useRef } from "react";
import "./editor.css";
import { kinds, type Kind, type Quiz, type Question } from "./types.ts";
import { blank, parsePaste, validate, hasChoiceKey } from "./quiz.ts";
import { popularReward } from "./verdicts.ts";
import {
  type DraftIssue,
  changeQuestionType,
  firstDraftIssue,
  validTimer,
  copyQuestion,
  withTimer,
} from "./draft.ts";

async function resize(file: File) {
  if (
    !/^image\/(png|jpeg|webp|gif)$/i.test(file.type) ||
    file.size > 15 * 1024 * 1024
  )
    throw Error("Use a PNG, JPG, GIF or WebP up to 15 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(scale * bitmap.width));
    canvas.height = Math.max(1, Math.round(scale * bitmap.height));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    bitmap.close();
  }
}

type PhotoProps = {
  value?: string;
  label: string;
  invalid?: boolean;
  run: (task: string, action: () => Promise<void>) => Promise<void>;
  change: (value?: string) => void;
};

function Photo({ value, label, invalid, change, run }: PhotoProps) {
  const input = useRef<HTMLInputElement>(null);
  function accept(file?: File) {
    if (!file || input.current?.matches(":disabled")) return;
    run("Preparing photo…", async () => change(await resize(file)));
  }
  return (
    <div className="qe-photo">
      <input
        hidden
        type="file"
        ref={input}
        accept="image/jpeg,image/png,image/gif,image/webp"
        aria-label={label}
        onChange={(e) => {
          accept(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        title={label + " · click, drop or paste"}
        aria-label={"Choose " + label}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? "draft-issue" : undefined}
        onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          accept(e.dataTransfer.files[0]);
        }}
        onPaste={(e) => {
          e.preventDefault();
          accept(e.clipboardData.files[0]);
        }}
      >
        {value ? <img src={value} alt={label} /> : "＋ Photo"}
      </button>
      {value && (
        <button
          type="button"
          aria-label={"Remove " + label}
          onClick={() => change()}
        >
          ×
        </button>
      )}
    </div>
  );
}

const names: Record<Kind, string> = {
  single: "Single choice",
  multi: "Multiple select",
  boolean: "True or false",
  picture: "Picture choice",
  poll: "Poll",
  anonymous: "Anonymous poll",
  popular: "Popular vote",
  text: "Text",
  number: "Number",
  order: "Ordering",
  rating: "Rating",
  cloud: "Word cloud",
};
const hint: Record<Kind, string> = {
  single: "Mark the correct answer.",
  multi: "Mark every correct answer.",
  picture: "Add a photo to every answer and mark the correct one.",
  boolean: "Mark the correct answer.",
  poll: "A vote without points.",
  anonymous: "A vote without names or points.",
  popular: `There is no correct answer. Everyone who picks the answer with the most votes earns ${popularReward}.`,
  text: "Players type an answer. Capitals and quote styles are ignored. Accents count.",
  number: "Enter the exact number players should guess.",
  order:
    "Pick a different position for each answer. Players must get the whole sequence right.",
  rating: "Players rate from 1 to 5. No points.",
  cloud: "Players submit a word or short phrase. No points.",
};

type Props = {
  initialPaste?: boolean;
  quiz: Quiz;
  onSave: (q: Quiz) => Promise<void>;
  onCancel: () => void;
  generate: (topic: string) => Promise<string>;
};

function useDraftFeedback() {
  const [error, setError] = useState<string | DraftIssue>("");
  const form = useRef<HTMLFieldSetElement>(null);
  const issue = typeof error === "string" ? null : error;
  useLayoutEffect(() => {
    if (!issue) return;
    const field = form.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    if (issue.index !== undefined)
      form.current
        ?.querySelector("nav [aria-current=true]")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }, [issue]);
  function feedback(field: string) {
    return issue?.field === field
      ? { "aria-invalid": true, "aria-describedby": "draft-issue" }
      : {};
  }
  const [busy, setBusy] = useState("");
  async function run(task: string, action: () => Promise<void>) {
    setBusy(task);
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  return { error, setError, form, issue, feedback, busy, run };
}

function useDraft(quiz: Quiz, initialPaste?: boolean) {
  const [draft, setDraft] = useState(() =>
    quiz.questions.length ? quiz : { ...quiz, questions: [blank()] },
  );
  const [index, setIndex] = useState(0);
  const status = useDraftFeedback();
  const { setError } = status;
  const [panel, setPanel] = useState<"copy" | "paste" | "ai" | null>(
    initialPaste ? "paste" : null,
  );
  const { questions } = draft;
  const q = questions[index];
  function edit(patch: Partial<Quiz>) {
    if (panel === "copy") setPanel(null);
    setDraft((old) => ({ ...old, ...patch }));
    setError("");
  }
  function update(patch: Partial<Question>) {
    edit({
      questions: questions.map((item, i) =>
        i === index ? { ...item, ...patch } : item,
      ),
    });
  }
  return {
    ...status,
    draft,
    index,
    setIndex,
    panel,
    setPanel,
    questions,
    q,
    edit,
    update,
  };
}

type Draft = ReturnType<typeof useDraft>;

export function Editor({
  quiz,
  onSave,
  onCancel,
  initialPaste,
  generate,
}: Props) {
  const state = useDraft(quiz, initialPaste);
  const { form, busy, error, index } = state;
  return (
    <section className="qe">
      <fieldset ref={form} disabled={!!busy}>
        <DraftHeader
          state={state}
          quiz={quiz}
          onSave={onSave}
          onCancel={onCancel}
        />
        <QuizTools state={state} generate={generate} />
        {error && (
          <p id="draft-issue" role="alert">
            {typeof error === "string" ? error : error.message}
          </p>
        )}
        {busy && <p role="status">{busy}</p>}
        <div className="qe-work">
          <QuestionList state={state} />
          <div className="qe-panel" key={index}>
            <QuestionSettings state={state} />
            <QuestionPrompt state={state} />
            <Answers state={state} />
            <QuestionActions state={state} />
          </div>
        </div>
      </fieldset>
    </section>
  );
}

function DraftHeader({
  state,
  quiz,
  onSave,
  onCancel,
}: Pick<Props, "quiz" | "onSave" | "onCancel"> & { state: Draft }) {
  const { draft, edit, setIndex, setError, feedback, run } = state;
  function save() {
    try {
      const checked = validate(draft);
      run("Saving…", () => onSave(checked));
    } catch (e) {
      const problem = firstDraftIssue(draft);
      if (problem?.index !== undefined) setIndex(problem.index);
      setError(problem ?? (e as Error).message);
    }
  }
  return (
    <div className="qe-head">
      <button
        className="secondary"
        onClick={() => {
          if (
            JSON.stringify(quiz) === JSON.stringify(draft) ||
            confirm("Discard your changes?")
          )
            onCancel();
        }}
      >
        Cancel
      </button>
      <input
        className="qe-title"
        aria-label="Quiz title"
        {...feedback("title")}
        value={draft.title}
        maxLength={100}
        placeholder="Quiz title"
        onChange={(e) => edit({ title: e.target.value })}
      />
      <button onClick={save}>Save quiz</button>
    </div>
  );
}

async function readQuiz(source: Blob) {
  if (source.size > 9000000) throw Error("Use an exported quiz under 9 MB.");
  const text = await source.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error(
      "Use a Quiz Night JSON export. For plain text, choose Paste quiz.",
    );
  }
  return validate(data, { fromFile: true });
}

function QuizTools({
  state,
  generate,
}: {
  state: Draft;
  generate: Props["generate"];
}) {
  const { panel, setPanel, draft, edit, questions, q, setIndex, run } = state;
  const [paste, setPaste] = useState("");
  const [topic, setTopic] = useState("");
  async function importQuiz(source: Blob) {
    const incoming = await readQuiz(source);
    if (
      (questions.length > 1 ||
        q.prompt ||
        q.image ||
        q.options.some((o) => o.text || o.image)) &&
      !confirm("Replace this draft with the imported quiz?")
    )
      return;
    edit({ ...incoming, id: draft.id });
    setPanel(null);
    setIndex(0);
    setPaste("");
  }
  return (
    <>
      <QuizToolbar state={state} importQuiz={importQuiz} />
      {panel === "copy" && <CopyPanel draft={draft} />}
      {panel === "paste" && (
        <PastePanel
          state={state}
          paste={paste}
          setPaste={setPaste}
          importQuiz={importQuiz}
        />
      )}
      {panel === "ai" && (
        <Generator
          topic={topic}
          setTopic={setTopic}
          onGenerate={() =>
            run("Generating…", async () => {
              setPaste(await generate(topic));
              setPanel("paste");
            })
          }
        />
      )}
    </>
  );
}

function QuizToolbar({
  state,
  importQuiz,
}: {
  state: Pick<
    Draft,
    "draft" | "edit" | "run" | "panel" | "setPanel" | "setError"
  >;
  importQuiz: (source: Blob) => Promise<void>;
}) {
  const { draft, edit, run } = state;
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="qe-tools row">
      <label>
        Theme{" "}
        <input
          aria-label="Theme"
          type="color"
          value={draft.theme}
          onChange={(e) => edit({ theme: e.target.value })}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={draft.music}
          onChange={(e) => edit({ music: e.target.checked })}
        />{" "}
        Music
      </label>
      <ToolButtons state={state} />
      <button className="secondary" onClick={() => file.current?.click()}>
        Import quiz
      </button>
      <input
        hidden
        type="file"
        aria-label="Import quiz"
        ref={file}
        accept=".json"
        onChange={(e) => {
          const source = e.target.files?.[0];
          e.target.value = "";
          if (source) run("Importing…", () => importQuiz(source));
        }}
      />
    </div>
  );
}

function ToolButtons({
  state,
}: {
  state: Pick<Draft, "panel" | "setPanel" | "draft" | "setError">;
}) {
  const { panel, setPanel, draft, setError } = state;
  return (
    <>
      <button
        className="secondary"
        onClick={() => {
          if (panel === "copy") {
            setPanel(null);
            return;
          }
          try {
            validate(draft);
            setPanel("copy");
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        Copy quiz
      </button>
      <button
        className="secondary"
        onClick={() => setPanel(panel === "paste" ? null : "paste")}
      >
        Paste quiz
      </button>
      <button
        className="secondary"
        onClick={() => setPanel(panel === "ai" ? null : "ai")}
      >
        Local AI
      </button>
    </>
  );
}

function CopyPanel({ draft }: { draft: Quiz }) {
  return (
    <div className="qe-panel">
      <p>
        Press ⌘C or Ctrl+C to keep this quiz with its photos. Use Paste quiz to
        import it into a new draft.
      </p>
      <textarea
        aria-label="Quiz JSON"
        readOnly
        autoFocus
        rows={3}
        onFocus={(e) => e.target.select()}
        onClick={(e) => e.currentTarget.select()}
        value={JSON.stringify(draft)}
      />
    </div>
  );
}

function PastePanel({
  state,
  paste,
  setPaste,
  importQuiz,
}: {
  state: Draft;
  paste: string;
  setPaste: (value: string) => void;
  importQuiz: (source: Blob) => Promise<void>;
}) {
  const { run, questions, q, edit, setIndex, setError, setPanel } = state;
  function insert() {
    try {
      if (paste.trimStart().startsWith("{")) {
        run("Importing…", () => importQuiz(new Blob([paste])));
        return;
      }
      const incoming = parsePaste(paste);
      const keep =
        questions.length === 1 &&
        !q.prompt &&
        !q.image &&
        q.options.every((o) => !o.text && !o.image)
          ? []
          : questions;
      if (keep.length + incoming.length > 100)
        throw Error("A quiz can have up to 100 questions.");
      edit({ questions: [...keep, ...incoming] });
      setIndex(keep.length);
      setPanel(null);
      setPaste("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="qe-panel">
      <p>
        One question per block. Add 2–4 answers, mark correct ones with * and
        leave a blank line between questions. You can also paste an entire Quiz
        Night JSON export.
      </p>
      <textarea
        aria-label="Paste questions"
        rows={7}
        value={paste}
        placeholder={
          "Capital of France?\n* Paris\nLondon\n\nWhich are even?\n* 2\n3\n* 4"
        }
        onChange={(e) => setPaste(e.target.value)}
      />
      <button onClick={insert}>Insert questions</button>
    </div>
  );
}

function Generator({
  topic,
  setTopic,
  onGenerate,
}: {
  topic: string;
  setTopic: (value: string) => void;
  onGenerate: () => void;
}) {
  return (
    <div className="qe-panel">
      <p>
        Generate a draft with Ollama running on the laptop. Verify every answer
        before playing.
      </p>
      <div className="row">
        <input
          placeholder="Topic"
          aria-label="Topic"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
        />
        <button disabled={!topic.trim()} onClick={onGenerate}>
          Generate
        </button>
      </div>
    </div>
  );
}

function QuestionList({
  state,
}: {
  state: Pick<
    Draft,
    "index" | "questions" | "edit" | "setIndex" | "issue" | "setError"
  >;
}) {
  const { index, questions, edit, setIndex, issue, setError } = state;
  return (
    <aside>
      <button
        onClick={() => {
          edit({ questions: [...questions, blank()] });
          setIndex(questions.length);
        }}
        disabled={questions.length >= 100}
      >
        Add question
      </button>
      <nav aria-label="Questions">
        {questions.map((item, i) => (
          <button
            key={i}
            className="secondary"
            aria-current={index === i}
            onClick={() => {
              if (issue) setError("");
              setIndex(i);
            }}
          >
            {i + 1}. {item.prompt || names[item.type]}
          </button>
        ))}
      </nav>
    </aside>
  );
}

function QuestionSettings({ state }: { state: Draft }) {
  const { q, index, questions, update } = state;
  const { type } = q;
  return (
    <div className="row">
      <strong>
        Question {index + 1} of {questions.length}
      </strong>
      <select
        aria-label="Question type"
        value={type}
        onChange={(e) => update(changeQuestionType(q, e.target.value as Kind))}
      >
        {kinds.map((kind) => (
          <option key={kind} value={kind}>
            {names[kind]}
          </option>
        ))}
      </select>
      <Timer state={state} />
    </div>
  );
}

function Timer({
  state,
}: {
  state: Pick<Draft, "q" | "questions" | "edit" | "update" | "feedback">;
}) {
  const { q, questions, edit, update, feedback } = state;
  const canApplyTimer =
    validTimer(q.seconds) &&
    questions.some((item) => item.seconds !== q.seconds);
  function applyTimer() {
    if (
      !confirm(`Set all ${questions.length} questions to ${q.seconds} seconds?`)
    )
      return;
    edit({
      questions: withTimer(questions, q.seconds),
    });
  }
  return (
    <div className="row">
      <label>
        <input
          aria-label="Seconds"
          {...feedback("seconds")}
          type="number"
          min="5"
          max="300"
          value={q.seconds || ""}
          onChange={(e) => update({ seconds: Number(e.target.value) })}
        />{" "}
        sec
      </label>
      {questions.length > 1 && (
        <button
          className="secondary"
          disabled={!canApplyTimer}
          onClick={applyTimer}
        >
          Apply to all
        </button>
      )}
    </div>
  );
}

function QuestionPrompt({
  state,
}: {
  state: Pick<Draft, "q" | "update" | "feedback" | "run">;
}) {
  const { q, update, feedback, run } = state;
  return (
    <>
      <div className="qe-line">
        <textarea
          className="qe-prompt"
          aria-label="Question"
          {...feedback("prompt")}
          rows={2}
          placeholder="Ask your question…"
          maxLength={300}
          value={q.prompt}
          onChange={(e) => update({ prompt: e.target.value })}
        />
        <Photo
          run={run}
          label="Question photo"
          value={q.image}
          change={(image) => update({ image })}
        />
      </div>
      <small>
        Add a picture beside the question or any answer. Click the photo button,
        drop an image on it or focus it and paste.
      </small>
      <p>{hint[q.type]}</p>
    </>
  );
}

type AnswerFields = Pick<Draft, "q" | "update" | "feedback" | "issue" | "run">;
function Answers({ state }: { state: AnswerFields }) {
  const { q, update, feedback } = state;
  const { options, type } = q;
  const key = Array.isArray(q.correct) ? q.correct : [];
  return (
    <>
      {options.map((_, i) => (
        <Choice key={i} state={state} index={i} />
      ))}
      {options.length > 0 && options.length < 4 && type !== "boolean" && (
        <button
          className="secondary"
          onClick={() =>
            update({
              options: [...options, { text: "" }],
              correct: type === "order" ? [...key, options.length] : key,
            })
          }
        >
          Add answer
        </button>
      )}
      {typeof q.correct === "string" && (
        <input
          aria-label="Correct answer"
          {...feedback("correct")}
          placeholder="Correct answer"
          maxLength={180}
          value={q.correct}
          onChange={(e) => update({ correct: e.target.value })}
        />
      )}
    </>
  );
}

function Choice({ state, index: i }: { state: AnswerFields; index: number }) {
  const { q, update, feedback, issue, run } = state;
  const { options, type } = q;
  const o = options[i];
  const key = Array.isArray(q.correct) ? q.correct : [];
  function setChoice(i: number, patch: Partial<Question["options"][number]>) {
    update({
      options: options.map((o, j) => (j === i ? { ...o, ...patch } : o)),
    });
  }
  function remove(i: number) {
    const correct = key.filter((k) => k !== i).map((k) => (k > i ? k - 1 : k));
    update({ options: options.filter((_, j) => j !== i), correct });
  }
  return (
    <div className="qe-line">
      <AnswerKey state={state} index={i} />
      <input
        type="text"
        aria-label={"Answer " + (i + 1)}
        {...feedback("option-" + i)}
        value={o.text}
        disabled={type === "boolean"}
        placeholder={"Answer " + (i + 1)}
        maxLength={120}
        onChange={(e) => setChoice(i, { text: e.target.value })}
      />
      <Photo
        run={run}
        label={"Answer " + (i + 1) + " photo"}
        invalid={issue?.field === "photo-" + i}
        value={o.image}
        change={(image) => setChoice(i, { image })}
      />
      {options.length > 2 && (
        <button
          className="secondary"
          aria-label={"Remove answer " + (i + 1)}
          onClick={() => remove(i)}
        >
          ×
        </button>
      )}
    </div>
  );
}

function AnswerKey({
  state,
  index: i,
}: {
  state: Pick<AnswerFields, "q" | "update" | "feedback">;
  index: number;
}) {
  const { q, update, feedback } = state;
  const { options, type } = q;
  const key = Array.isArray(q.correct) ? q.correct : [];
  const scored = hasChoiceKey(type);
  function check(i: number) {
    update({
      correct:
        type !== "multi"
          ? [i]
          : key.includes(i)
            ? key.filter((k) => k !== i)
            : [...key, i].sort(),
    });
  }
  function position(i: number, rank: number) {
    const correct = [...key];
    const old = correct.indexOf(i);
    correct[old] = correct[rank];
    correct[rank] = i;
    update({ correct });
  }
  return (
    <>
      {scored && (
        <input
          type={type === "multi" ? "checkbox" : "radio"}
          name={type === "multi" ? undefined : "correct"}
          checked={key.includes(i)}
          aria-label={"Correct answer " + (i + 1)}
          {...(i === 0 && feedback("correct"))}
          onChange={() => check(i)}
        />
      )}
      {type === "order" && (
        <select
          aria-label={"Position of answer " + (i + 1)}
          value={key.indexOf(i)}
          onChange={(e) => position(i, Number(e.target.value))}
        >
          {options.map((_, j) => (
            <option key={j} value={j}>
              {j + 1}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

function QuestionActions({
  state,
}: {
  state: Pick<Draft, "questions" | "index" | "q" | "edit" | "setIndex">;
}) {
  const { questions, index, q, edit, setIndex } = state;
  function move(delta: number) {
    const list = [...questions];
    list.splice(index, 1);
    list.splice(index + delta, 0, q);
    edit({ questions: list });
    setIndex(index + delta);
  }
  function duplicateQuestion() {
    edit({ questions: copyQuestion(questions, index) });
    setIndex(index + 1);
  }
  return (
    <footer className="row">
      <button
        className="secondary"
        disabled={questions.length >= 100}
        onClick={duplicateQuestion}
      >
        Duplicate question
      </button>
      <button
        className="secondary"
        disabled={index === 0}
        onClick={() => move(-1)}
      >
        Move up
      </button>
      <button
        className="secondary"
        disabled={index === questions.length - 1}
        onClick={() => move(1)}
      >
        Move down
      </button>
      <button
        className="secondary"
        disabled={questions.length === 1}
        onClick={() => {
          edit({ questions: questions.filter((_, i) => i !== index) });
          setIndex(Math.max(0, index - 1));
        }}
      >
        Delete question
      </button>
    </footer>
  );
}
