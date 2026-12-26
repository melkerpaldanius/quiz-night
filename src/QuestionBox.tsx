import React, { useState } from "react";
import { hostQuestionLength, type QuestionBoxView } from "./questionBox.ts";

type Props = {
  box?: QuestionBoxView | null;
  host: boolean;
  review: boolean;
  disabled: boolean;
  send: (event: string, body: object, done?: () => void) => void;
};

type Controls = Omit<Props, "host">;

function HostQuestionBox({ box, disabled, review, send }: Controls) {
  const moderate = (action: string, id?: number) =>
    send("questionBox", { action, id });
  return (
    <aside className="question-box" aria-label="Question box">
      <button
        className="secondary"
        disabled={disabled}
        onClick={() => moderate(box?.open ? "close" : "open")}
      >
        {box?.open ? "Close question box" : "Open question box"}
      </button>
      {review && !!box?.entries.length && (
        <details>
          <summary>Review questions</summary>
          <ul>
            {box.entries.map((entry) => (
              <li key={entry.id}>
                <p>{entry.text}</p>
                <span>{entry.support} supporting</span>
                <div className="row">
                  <button
                    className="secondary"
                    disabled={disabled}
                    onClick={() =>
                      moderate(entry.approved ? "show" : "approve", entry.id)
                    }
                  >
                    {entry.approved ? "Show on shared screen" : "Approve"}
                  </button>
                  <button
                    className="secondary"
                    disabled={disabled}
                    onClick={() => moderate("reject", entry.id)}
                  >
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
      {box?.open && !review && <p>Review questions on a paired device.</p>}
      {box?.featured && (
        <section aria-label="Question from the room">
          <h2>Question from the room</h2>
          <p>{box.featured.text}</p>
          <button
            className="secondary"
            disabled={disabled}
            onClick={() => moderate("hide")}
          >
            Hide question
          </button>
        </section>
      )}
    </aside>
  );
}

function PlayerQuestionBox({ box, disabled, send }: Controls) {
  const [text, setText] = useState("");
  if (!box) return null;
  if (!box.open) return <p className="question-box">Question box closed</p>;
  const remaining = box.remaining ?? 0;
  return (
    <aside className="question-box" aria-label="Question box">
      <p>
        {remaining} {remaining === 1 ? "question" : "questions"} left
      </p>
      {remaining > 0 && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!disabled && text.trim())
              send("askHost", { text }, () => setText(""));
          }}
        >
          <label>
            Your question for the host
            <textarea
              maxLength={hostQuestionLength}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <button className="secondary" disabled={disabled || !text.trim()}>
            Send question
          </button>
        </form>
      )}
      {!!box.entries.length && (
        <ul>
          {box.entries.map((entry) => (
            <li key={entry.id}>
              <p>{entry.text}</p>
              <span>{entry.support} supporting</span>
              {!entry.mine && (
                <button
                  className="secondary"
                  disabled={disabled || entry.supported}
                  onClick={() => send("supportHostQuestion", { id: entry.id })}
                >
                  {entry.supported ? "Supported" : "Support"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

export function QuestionBox({ host, ...controls }: Props) {
  return host ? (
    <HostQuestionBox {...controls} />
  ) : (
    <PlayerQuestionBox {...controls} />
  );
}
