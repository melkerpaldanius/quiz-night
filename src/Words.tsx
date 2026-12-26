import React, { useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Plus, Send, X } from "lucide-react";
import type { Answer, Question } from "./types.ts";
import { eachOnce, hasWord, maxWords, wordLimit, wordsLeft } from "./words.ts";

// The words that a player has added but not sent, and the one in the field.
function useWords(limit: number) {
  const [words, collect] = useState<string[]>([]);
  const [text, write] = useState("");
  const [again, setAgain] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const send = useRef<HTMLButtonElement>(null);
  const word = text.trim();
  // A phone only keeps or opens its keyboard while it handles the tap.
  function change(next: string[]) {
    flushSync(() => collect(next));
    (next.length < limit ? field : send).current?.focus();
  }
  return {
    words,
    text,
    word,
    field,
    send,
    message: again
      ? `You already have “${again}”. Try another word.`
      : wordsLeft(words, limit),
    type(text: string) {
      write(text);
      setAgain("");
    },
    add() {
      if (hasWord(words, word)) {
        setAgain(word);
        field.current?.select();
        return;
      }
      write("");
      change([...words, word]);
    },
    remove: (word: string) => change(words.filter((other) => other !== word)),
  };
}

type Words = ReturnType<typeof useWords>;

function WordField({ state, limit }: { state: Words; limit: number }) {
  const { words, text, word, field, type, add } = state;
  const full = words.length === limit;
  return (
    <form
      className="row several-words"
      onSubmit={(e) => {
        e.preventDefault();
        add();
      }}
    >
      <input
        ref={field}
        aria-label="Your word"
        placeholder={
          full ? `All ${limit} added` : `Word ${words.length + 1} of ${limit}`
        }
        enterKeyHint="enter"
        maxLength={40}
        disabled={full}
        value={text}
        onChange={(e) => type(e.target.value)}
      />
      <button className="secondary" disabled={!word}>
        <Plus size={18} aria-hidden />
        Add
      </button>
    </form>
  );
}

// Where a player collects a few words and sends them together. The field and
// the button stay where they are, because a phone's keyboard covers the rest.
export function SeveralWords({
  q,
  timeLeft,
  onVote,
}: {
  q: Question;
  // Milliseconds from now, if the question has a clock.
  timeLeft?: number;
  onVote: (answer: Answer) => void;
}) {
  const limit = wordLimit(q);
  const state = useWords(limit);
  const { words, word, send, message, remove } = state;
  // Someone who added a word meant it, unless it is on its way already.
  const sendInTime = useEffectEvent(() => {
    if (words.length && !send.current?.matches(":disabled"))
      onVote(eachOnce(words));
  });
  useEffect(() => {
    if (!timeLeft) return;
    const timer = setTimeout(sendInTime, timeLeft - 1000);
    return () => clearTimeout(timer);
  }, [timeLeft]);
  return (
    <>
      <WordField state={state} limit={limit} />
      <button
        ref={send}
        className="vote-submit"
        disabled={!words.length && !word}
        onClick={() => onVote(eachOnce(word ? [...words, word] : words))}
      >
        <Send size={18} aria-hidden />
        Submit
      </button>
      <p className="words-left" role="status">
        {message}
      </p>
      <ul className="my-words" aria-label="Your words">
        {words.map((mine) => (
          <li key={mine}>
            <button
              className="secondary"
              aria-label={"Remove " + mine}
              onClick={() => remove(mine)}
            >
              {mine}
              <X size={18} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

// The host's choice in the editor. One word is not saved, as in older quizzes.
export function WordsPerPlayer({
  q,
  update,
}: {
  q: Question;
  update: (patch: Partial<Question>) => void;
}) {
  return (
    <select
      aria-label="Words per player"
      value={wordLimit(q)}
      onChange={(e) => {
        const words = Number(e.target.value);
        update({ words: words > 1 ? words : undefined });
      }}
    >
      <option value={1}>One word per player</option>
      <option value={2}>Up to two words per player</option>
      <option value={maxWords}>Up to three words per player</option>
    </select>
  );
}
