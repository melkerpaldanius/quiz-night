import React, { useState } from "react";
import type { Preferences } from "./generate.ts";
import type { Question } from "./types.ts";
import { kindNames } from "./quizDraft.ts";

export type Generate = (settings: Preferences) => Promise<Question[]>;

export function Generator({
  hidden,
  generate,
  run,
  insert,
}: {
  hidden: boolean;
  generate: Generate;
  run: (task: string, action: () => Promise<void>) => void;
  insert: (items: Question[]) => void;
}) {
  const [settings, setSettings] = useState<Preferences>({
    topic: "",
    source: "",
    count: 5,
    difficulty: "Medium",
    language: "English",
    boolean: false,
    text: false,
  });
  const [review, setReview] = useState<{
    questions: Question[];
    requested: number;
  }>();
  const [checked, setChecked] = useState<boolean[]>([]);
  const update = (patch: Partial<Preferences>) =>
    setSettings({ ...settings, ...patch });
  const selected = review?.questions.filter((_, i) => checked[i]) ?? [];
  function request() {
    run("Generating…", async () => {
      const questions = await generate(settings);
      setReview({ questions, requested: settings.count });
      setChecked([]);
    });
  }
  if (hidden) return null;
  return (
    <div className="qe-panel qe-generator">
      <Settings settings={settings} update={update} request={request} />
      {review && (
        <Review
          {...review}
          checked={checked}
          setChecked={setChecked}
          add={() =>
            run("Adding…", async () => {
              insert(selected);
              setReview(undefined);
            })
          }
        />
      )}
    </div>
  );
}

type Fields = {
  settings: Preferences;
  update: (patch: Partial<Preferences>) => void;
};
function Settings({
  settings,
  update,
  request,
}: Fields & { request: () => void }) {
  const { topic, source, count, language } = settings;
  const ready =
    (topic.trim() || source.trim()) &&
    language.trim() &&
    count >= 1 &&
    count <= 20 &&
    Number.isInteger(count);
  return (
    <>
      {" "}
      <p>
        Give Ollama a topic or a text to draw questions from. Ollama runs on the
        host computer.
      </p>
      <input
        placeholder="Topic"
        aria-label="Topic"
        value={topic}
        maxLength={500}
        onChange={(e) => update({ topic: e.target.value })}
      />
      <textarea
        placeholder="Source text (up to 10,000 characters)"
        aria-label="Source text"
        rows={3}
        maxLength={10000}
        value={source}
        onChange={(e) => update({ source: e.target.value })}
      />
      <Criteria settings={settings} update={update} />{" "}
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={settings.boolean}
            onChange={(e) => update({ boolean: e.target.checked })}
          />
          Include true or false
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.text}
            onChange={(e) => update({ text: e.target.checked })}
          />
          Include typed answers
        </label>
        <button disabled={!ready} onClick={request}>
          Generate
        </button>
      </div>
    </>
  );
}
function Criteria({
  settings: { count, difficulty, language },
  update,
}: Fields) {
  return (
    <div className="row">
      <label>
        Number of questions
        <input
          type="number"
          min={1}
          max={20}
          value={Number.isNaN(count) ? "" : count}
          onChange={(e) => update({ count: e.target.valueAsNumber })}
        />
      </label>
      <label>
        Difficulty
        <select
          value={difficulty}
          onChange={(e) =>
            update({
              difficulty: e.target.value as Preferences["difficulty"],
            })
          }
        >
          <option>Easy</option>
          <option>Medium</option>
          <option>Hard</option>
        </select>
      </label>
      <label>
        Language
        <input
          maxLength={60}
          value={language}
          onChange={(e) => update({ language: e.target.value })}
        />
      </label>
    </div>
  );
}
function Review({
  questions,
  requested,
  checked,
  setChecked,
  add,
}: {
  questions: Question[];
  requested: number;
  checked: boolean[];
  setChecked: (next: boolean[]) => void;
  add: () => void;
}) {
  return (
    <section>
      <p role="status">
        {questions.length} of {requested} questions ready. Check each answer and
        tick the questions to keep.
      </p>
      {questions.map((q, i) => (
        <label key={i}>
          <input
            type="checkbox"
            checked={checked[i] ?? false}
            onChange={(e) => {
              const next = [...checked];
              next[i] = e.target.checked;
              setChecked(next);
            }}
          />
          <span>
            {kindNames[q.type]} · {q.prompt}
            <br />
            {typeof q.correct === "string"
              ? q.correct
              : q.options.map(({ text }, j) => (
                  <span key={j}>
                    {j > 0 ? " · " : ""}
                    {q.correct[0] === j ? "✓ " : ""}
                    {text}
                  </span>
                ))}
          </span>
        </label>
      ))}
      <button disabled={!checked.some(Boolean)} onClick={add}>
        Insert questions
      </button>
    </section>
  );
}
