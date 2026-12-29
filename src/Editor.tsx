import React, { useEffect, useLayoutEffect, useState, useRef } from "react";
import "./editor.css";
import { Generator, type Generate } from "./Generator.tsx";
import {
  kinds,
  type Kind,
  type Quiz,
  type QuizSummary,
  type Question,
} from "./types.ts";
import {
  kindNames,
  blank,
  fewestAnswers,
  parsePaste,
  AmbiguousPaste,
  type PasteFormat,
  hasChoiceKey,
} from "./quizDraft.ts";
import { maxAnswers, maxSpellings } from "./answers.ts";
import { asked, isCard, nameAt } from "./cards.ts";
import {
  addChoice,
  markChoice,
  markedChoices,
  placeChoice,
  removeChoice,
} from "./choices.ts";
import { CardFields } from "./CardFields.tsx";
import { ClipFields } from "./ClipFields.tsx";
import { scoreFor, tuneNames, type Tune } from "./music.ts";
import { playMusic } from "./playMusic.ts";
import { MemeFields } from "./MemeFields.tsx";
import { Photo } from "./Photo.tsx";
import { otherQuizzes, QuestionPicker } from "./QuestionPicker.tsx";
import { awardsPoints } from "./scoring.ts";
import { SpotFields } from "./SpotFields.tsx";
import { EndsFields } from "./EndsFields.tsx";
import { reward } from "./verdicts.ts";
import { WordsPerPlayer } from "./Words.tsx";
import {
  type DraftIssue,
  changePhoto,
  changeTypeAgain,
  firstDraftIssue,
  firstAdded,
  isUntouched,
  moveQuestion,
  validTimer,
  copyQuestion,
  insertQuestions as insertAfter,
  withTimer,
} from "./draft.ts";

const hint: Partial<Record<Kind, string>> = {
  single: "Mark the correct answer.",
  multi: "Mark every correct answer.",
  picture: "Add a photo to every answer and mark the correct one.",
  boolean: "Mark the correct answer.",
  poll: "A vote without points.",
  anonymous: "A vote without names or points.",
  favorites:
    "Players put all the answers in order, with their favorite first. The room gets one combined order. No points.",
  ends: "Name two ends and one to six things. Players place each thing on the line between them, and the shared screen shows where the room stands. No points.",
  text: "Players type an answer. Capitals and quote styles are ignored. Accents count.",
  number: "Enter the exact number players should guess.",
  order:
    "Pick a different position for each answer. Players must get the whole sequence right.",
  rating: "Players rate from 1 to 5. No points.",
  ratings:
    "Players give each of these 1 to 5 and can leave some out. The shared screen shows the averages, best first. No points.",
  cloud: "Players submit a word or short phrase. No points.",
  open: "Players write up to 180 characters, and the shared screen shows every answer. No points.",
  spot: "Click the photo below to place a circle on the right spot. Drag it to move it. Players point at the photo, and everyone inside the circle is right.",
};

function hintFor(q: Question) {
  if (q.type === "popular")
    return `There is no correct answer. Everyone who picks the answer with the most votes earns ${reward(q)}.`;
  if (q.closest)
    return `Enter the right number. Whoever is nearest earns ${reward(q)}, and equally near guesses all win.`;
  return hint[q.type];
}

type Props = {
  initialPaste?: boolean;
  quiz: Quiz;
  // The saved quizzes, to pick questions from, and how to get one with photos.
  library?: QuizSummary[];
  load: (id: string) => Promise<Quiz>;
  onSave: (q: Quiz) => Promise<void>;
  onCancel: () => void;
  generate: Generate;
};

function useDraftFeedback() {
  const [error, setError] = useState<string | DraftIssue>("");
  const [busy, setBusy] = useState("");
  const form = useRef<HTMLFieldSetElement>(null);
  const issue = typeof error === "string" ? null : error;
  useLayoutEffect(() => {
    if (!issue || busy) return;
    const field = form.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    if (issue.index !== undefined)
      form.current
        ?.querySelector("nav [aria-current=true]")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }, [issue, busy]);
  function feedback(field: string) {
    return issue?.field === field
      ? { "aria-invalid": true, "aria-describedby": "draft-issue" }
      : {};
  }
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
  const [panel, setPanel] = useState<"copy" | "paste" | "pick" | "ai" | null>(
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
  library = [],
  load,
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
        <QuizTools
          state={state}
          library={library}
          load={load}
          generate={generate}
        />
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
            {isCard(state.q) ? (
              <CardFields state={state} />
            ) : (
              <>
                <QuestionPrompt state={state} />
                <Answers state={state} />
                <MemeFields state={state} />
              </>
            )}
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
  const changed = JSON.stringify(quiz) !== JSON.stringify(draft);
  // The browser asks before a reload or a closed tab loses the draft.
  useEffect(() => {
    if (!changed) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [changed]);
  function save() {
    void run("Saving…", async () => {
      const { validate } = await import("./quiz.ts");
      let checked: Quiz;
      try {
        checked = validate(draft);
      } catch (e) {
        const problem = firstDraftIssue(draft);
        if (problem?.index !== undefined) setIndex(problem.index);
        setError(problem ?? (e as Error).message);
        return;
      }
      await onSave(checked);
    });
  }
  return (
    <div className="qe-head">
      <button
        className="secondary"
        onClick={() => {
          if (!changed || confirm("Discard your changes?")) onCancel();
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
  const { validate } = await import("./quiz.ts");
  return validate(data, { fromFile: true });
}

function QuizTools({
  state,
  library,
  load,
  generate,
}: Pick<Props, "load" | "generate"> & {
  state: Draft;
  library: QuizSummary[];
}) {
  const { panel, setPanel, draft, edit, questions, setIndex, run } = state;
  const [paste, setPaste] = useState("");

  async function importQuiz(source: Blob) {
    const incoming = await readQuiz(source);
    if (
      !isUntouched(questions) &&
      !confirm("Replace this draft with the imported quiz?")
    )
      return;
    edit({ ...noSettings, ...incoming, id: draft.id });
    setPanel(null);
    setIndex(0);
    setPaste("");
  }
  return (
    <>
      <QuizToolbar
        state={state}
        importQuiz={importQuiz}
        canPick={otherQuizzes(library, draft).length > 0}
      />
      {panel === "pick" && (
        <QuestionPicker library={library} load={load} state={state} />
      )}
      {panel === "copy" && <CopyPanel draft={draft} />}
      {panel === "paste" && (
        <PastePanel
          state={state}
          paste={paste}
          setPaste={setPaste}
          importQuiz={importQuiz}
        />
      )}
      <Generator
        hidden={panel !== "ai"}
        generate={generate}
        run={run}
        insert={(items) => insertQuestions(state, items)}
      />
    </>
  );
}

// The color and the picture of a quiz.
function Look({ state }: { state: Pick<Draft, "draft" | "edit" | "run"> }) {
  const { draft, edit, run } = state;
  return (
    <>
      <label>
        Theme{" "}
        <input
          aria-label="Theme"
          type="color"
          value={draft.theme}
          onChange={(e) => edit({ theme: e.target.value })}
        />
      </label>
      <Photo
        run={run}
        label="Cover picture"
        empty="＋ Cover"
        value={draft.image}
        change={(image) => edit({ image })}
      />
    </>
  );
}

function QuizToolbar({
  state,
  importQuiz,
  canPick,
}: {
  canPick: boolean;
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
      <Look state={state} />
      <label>
        <input
          type="checkbox"
          checked={draft.music}
          onChange={(e) => edit({ music: e.target.checked })}
        />{" "}
        Music
      </label>
      {draft.music && (
        <TuneChoice tune={draft.tune} choose={(tune) => edit({ tune })} />
      )}
      <GameSettings state={state} />
      <ToolButtons state={state} canPick={canPick} />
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
          if (source) void run("Importing…", () => importQuiz(source));
        }}
      />
    </div>
  );
}

// A host can hear a tune before the guests do. Another choice stops the last one.
function TuneChoice({
  tune = "owl",
  choose,
}: {
  tune?: Tune;
  choose: (tune: Tune) => void;
}) {
  const [playing, play] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const context = new AudioContext();
    const once = { ...scoreFor("question", tune)!, loop: false };
    const stop = playMusic(context, once, () => play(false));
    return () => {
      stop();
      void context.close();
    };
  }, [playing]);
  return (
    <>
      <select
        aria-label="Tune"
        value={tune}
        onChange={(e) => {
          play(false);
          choose(e.target.value as Tune);
        }}
      >
        {Object.entries(tuneNames).map(([tune, name]) => (
          <option key={tune} value={tune}>
            {name}
          </option>
        ))}
      </select>
      {window.AudioContext && (
        <button className="secondary" onClick={() => play(!playing)}>
          {playing ? "Stop" : "Listen"}
        </button>
      )}
    </>
  );
}

function GameSettings({ state }: { state: Pick<Draft, "draft" | "edit"> }) {
  const { draft, edit } = state;
  return (
    <>
      <select
        aria-label="Points"
        value={draft.samePoints ? "same" : (draft.speedMode ?? "speed")}
        onChange={(e) =>
          edit({
            samePoints: e.target.value === "same" || undefined,
            speedMode: e.target.value === "wide" ? "wide" : undefined,
          })
        }
      >
        <option value="speed">Faster answers earn more</option>
        <option value="wide">Faster answers earn 1–1,000 points</option>
        <option value="same">Same points for everyone</option>
      </select>
      <select
        aria-label="Standings"
        value={draft.secret ? "secret" : "open"}
        onChange={(e) =>
          edit({ secret: e.target.value === "secret" || undefined })
        }
      >
        <option value="open">Standings after every question</option>
        <option value="secret">Standings secret until the podium</option>
      </select>
    </>
  );
}

// An imported quiz brings its own settings, also when it has none.
const noSettings = {
  tune: undefined,
  samePoints: undefined,
  speedMode: undefined,
  secret: undefined,
  image: undefined,
};

function ToolButtons({
  state,
  canPick,
}: {
  canPick: boolean;
  state: Pick<Draft, "panel" | "setPanel" | "draft" | "run">;
}) {
  const { panel, setPanel, draft, run } = state;
  return (
    <>
      <button
        className="secondary"
        onClick={() => {
          if (panel === "copy") {
            setPanel(null);
            return;
          }
          void run("Preparing quiz…", async () => {
            const { validate } = await import("./quiz.ts");
            validate(draft);
            setPanel("copy");
          });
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
      {canPick && (
        <button
          className="secondary"
          onClick={() => setPanel(panel === "pick" ? null : "pick")}
        >
          Add from another quiz
        </button>
      )}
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
        Press ⌘C or Ctrl+C to keep this quiz with its photos and sounds. Use
        Paste quiz to import it into a new draft.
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

function insertQuestions(
  { questions, edit, setIndex, setPanel }: Draft,
  incoming: Question[],
) {
  const keep = isUntouched(questions) ? [] : questions;
  if (keep.length + incoming.length > 100)
    throw Error("A quiz can have up to 100 questions.");
  edit({ questions: [...keep, ...incoming] });
  setIndex(keep.length);
  setPanel(null);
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
  const { run, setError } = state;
  const [choice, setChoice] = useState<{ source: string; message: string }>();
  const ambiguity = choice?.source === paste && choice.message;
  function insert(format?: PasteFormat) {
    let incoming;
    try {
      incoming = parsePaste(paste, format);
      insertQuestions(state, incoming);
      setPaste("");
    } catch (e) {
      if (e instanceof AmbiguousPaste) {
        setError("");
        return setChoice({ source: paste, message: e.message });
      }
      if (!incoming && !format && paste.trimStart().startsWith("{"))
        return void run("Importing…", () => importQuiz(new Blob([paste])));
      setError((e as Error).message);
    }
  }
  return (
    <div className="qe-panel">
      <p>
        Paste text blocks separated by blank lines, spreadsheet rows starting
        with the question, or a Quiz Night JSON export. Give each question 2–6
        answers and mark correct ones with *.
      </p>
      <textarea
        aria-label="Paste questions"
        rows={7}
        value={paste}
        placeholder={"Capital of France?\n* Paris\nLondon"}
        onChange={(e) => setPaste(e.target.value)}
      />
      {ambiguity && <p role="status">{ambiguity}</p>}
      <div className="row">
        <button onClick={() => insert(ambiguity ? "text" : undefined)}>
          {ambiguity ? "Insert as text" : "Insert questions"}
        </button>
        {ambiguity && (
          <button onClick={() => insert("spreadsheet")}>
            Insert as spreadsheet
          </button>
        )}
      </div>
    </div>
  );
}

function QuestionList({
  state,
}: {
  state: Pick<
    Draft,
    "draft" | "index" | "questions" | "edit" | "setIndex" | "issue" | "setError"
  >;
}) {
  const { draft, index, questions, edit, setIndex, issue, setError } = state;
  // Cards belong between questions, so a new one follows the open question.
  function addCard() {
    edit({ questions: insertAfter(draft, index, [blank("title")]) });
    setIndex(firstAdded(questions, index));
  }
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
      <button
        className="secondary"
        onClick={addCard}
        disabled={questions.length >= 100}
      >
        Add title card
      </button>
      <nav aria-label="Questions">
        {questions.map((item, i) => (
          <button
            key={i}
            className={"secondary" + (isCard(item) ? " qe-card" : "")}
            aria-current={index === i}
            onClick={() => {
              if (issue) setError("");
              setIndex(i);
            }}
          >
            {!isCard(item) && asked(questions.slice(0, i + 1)).length + ". "}
            {item.prompt || kindNames[item.type]}
          </button>
        ))}
      </nav>
    </aside>
  );
}

function QuestionSettings({ state }: { state: Draft }) {
  const { q, index, questions, edit, update } = state;
  const { type } = q;
  // What this question was before, until another one takes its place.
  const place = index + " of " + questions.length;
  const past = useRef({ place, versions: [] as Question[] });
  if (past.current.place !== place) past.current = { place, versions: [] };
  // Replace the question. An update would bring back what the change removed.
  function changeType(next: Kind) {
    const { versions } = past.current;
    const changed = changeTypeAgain(q, next, versions);
    versions.unshift(q);
    edit({ questions: questions.map((q, i) => (i === index ? changed : q)) });
  }
  return (
    <div className="row">
      <strong>
        {nameAt(questions, index)}
        {!isCard(q) && " of " + asked(questions).length}
      </strong>
      <select
        aria-label="Question type"
        value={type}
        onChange={(e) => changeType(e.target.value as Kind)}
      >
        {[...kinds, "title" as const].map((kind) => (
          <option key={kind} value={kind}>
            {kindNames[kind]}
          </option>
        ))}
      </select>
      {!isCard(q) && <Timer state={state} />}
      {awardsPoints(q) && (
        <label>
          <input
            type="checkbox"
            checked={!!q.golden}
            onChange={(e) => update({ golden: e.target.checked || undefined })}
          />
          Golden question
        </label>
      )}
    </div>
  );
}

function Timer({
  state,
}: {
  state: Pick<Draft, "q" | "questions" | "edit" | "update" | "feedback">;
}) {
  const { q, questions, edit, update, feedback } = state;
  const timed = asked(questions);
  const canApplyTimer =
    validTimer(q.seconds) && timed.some((item) => item.seconds !== q.seconds);
  function applyTimer() {
    if (!confirm(`Set all ${timed.length} questions to ${q.seconds} seconds?`))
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
      {timed.length > 1 && (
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
  state: Pick<Draft, "q" | "update" | "feedback" | "issue" | "run">;
}) {
  const { q, update, feedback, issue, run } = state;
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
          invalid={issue?.field === "photo"}
          value={q.image}
          change={(image) => update(changePhoto(q, image))}
        />
      </div>
      <small>
        Add a picture beside the question or any answer. Click the photo button,
        drop an image on it or focus it and paste.
      </small>
      {q.image && q.type !== "spot" && (
        <label>
          <input
            type="checkbox"
            checked={!!q.stepPhoto}
            onChange={(e) =>
              update({ stepPhoto: e.target.checked || undefined })
            }
          />
          Show the photo step by step
        </label>
      )}
      <ClipFields state={state} />
      <p>{hintFor(q)}</p>
    </>
  );
}

type AnswerFields = Pick<Draft, "q" | "update" | "feedback" | "issue" | "run">;
function Answers({ state }: { state: AnswerFields }) {
  const { q, update } = state;
  const { options, type } = q;
  return (
    <>
      {type === "ends" && <EndsFields state={state} />}
      {options.map((_, i) => (
        <Choice key={i} state={state} index={i} />
      ))}
      {options.length > 0 &&
        options.length < maxAnswers &&
        type !== "boolean" && (
          <button className="secondary" onClick={() => update(addChoice(q))}>
            Add {type === "ends" ? "thing" : "answer"}
          </button>
        )}
      {typeof q.correct === "string" && <TypedKey state={state} />}
      {type === "cloud" && <WordsPerPlayer q={q} update={update} />}
      {type === "open" && (
        <label>
          <input
            type="checkbox"
            checked={!!q.named}
            onChange={(e) => update({ named: e.target.checked || undefined })}
          />
          Show names beside the answers
        </label>
      )}
      {type === "spot" && <SpotFields state={state} />}
    </>
  );
}

// The answer to a question without choices.
function TypedKey({ state }: { state: AnswerFields }) {
  const { q, update, feedback } = state;
  const { type } = q;
  return (
    <>
      {type === "number" && (
        <select
          aria-label="Who earns points"
          value={q.closest ? "closest" : "exact"}
          onChange={(e) =>
            update({ closest: e.target.value === "closest" || undefined })
          }
        >
          <option value="exact">Exact number</option>
          <option value="closest">Closest wins</option>
        </select>
      )}
      <input
        aria-label="Correct answer"
        {...feedback("correct")}
        placeholder="Correct answer"
        maxLength={180}
        value={String(q.correct)}
        onChange={(e) => update({ correct: e.target.value })}
      />
      {type === "text" && (
        <label className="qe-stack">
          Also accept
          <textarea
            aria-describedby="accept-hint"
            {...feedback("accept")}
            rows={2}
            placeholder="Optional"
            value={q.accept?.join("\n") ?? ""}
            onChange={(e) => update({ accept: e.target.value.split("\n") })}
          />
          <small id="accept-hint">
            Other spellings that are just as right, one per line. Up to{" "}
            {maxSpellings}.
          </small>
        </label>
      )}
    </>
  );
}

function Choice({ state, index: i }: { state: AnswerFields; index: number }) {
  const { q, update, feedback, issue, run } = state;
  const { options, type } = q;
  const o = options[i];
  const name = (type === "ends" ? "Thing " : "Answer ") + (i + 1);
  function setChoice(i: number, patch: Partial<Question["options"][number]>) {
    update({
      options: options.map((o, j) => (j === i ? { ...o, ...patch } : o)),
    });
  }
  return (
    <div className="qe-line">
      <AnswerKey state={state} index={i} />
      <input
        type="text"
        aria-label={name}
        {...feedback("option-" + i)}
        value={o.text}
        disabled={type === "boolean"}
        placeholder={name}
        maxLength={120}
        onChange={(e) => setChoice(i, { text: e.target.value })}
      />
      <Photo
        run={run}
        label={name + " photo"}
        invalid={issue?.field === "photo-" + i}
        value={o.image}
        change={(image) => setChoice(i, { image })}
      />
      {options.length > fewestAnswers(type) && (
        <button
          className="secondary"
          aria-label={"Remove " + name.toLowerCase()}
          onClick={() => update(removeChoice(q, i))}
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
  const marked = markedChoices(q);
  const scored = hasChoiceKey(type);
  return (
    <>
      {scored && (
        <input
          type={type === "multi" ? "checkbox" : "radio"}
          name={type === "multi" ? undefined : "correct"}
          checked={marked.includes(i)}
          aria-label={"Correct answer " + (i + 1)}
          {...(i === 0 && feedback("correct"))}
          onChange={() => update(markChoice(q, i))}
        />
      )}
      {type === "order" && (
        <select
          aria-label={"Position of answer " + (i + 1)}
          value={marked.indexOf(i)}
          onChange={(e) => update(placeChoice(q, i, Number(e.target.value)))}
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
  const what = isCard(q) ? "title card" : "question";
  function move(delta: number) {
    edit({ questions: moveQuestion(questions, index, delta) });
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
        Duplicate {what}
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
        Delete {what}
      </button>
    </footer>
  );
}
