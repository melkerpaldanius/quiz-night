import React, { useEffect, useState } from "react";
import type { State, Question } from "./types.ts";

function read(q: Question, voice: SpeechSynthesisVoice, done: () => void) {
  const choices =
    q.type === "rating"
      ? ["1", "2", "3", "4", "5"]
      : q.options.map((o, i) => o.text || String.fromCharCode(65 + i));
  const lines = [q.prompt, ...(q.ends ?? []), ...choices];
  let active = true;
  function finish() {
    if (!active) return;
    active = false;
    done();
  }
  function next() {
    if (!active) return;
    const text = lines.shift();
    if (!text) return finish();
    const line = new SpeechSynthesisUtterance(text);
    line.voice = voice;
    line.lang = voice.lang;
    line.onend = next;
    line.onerror = finish;
    try {
      speechSynthesis.speak(line);
    } catch {
      finish();
    }
  }
  next();
  return () => {
    if (!active) return;
    active = false;
    speechSynthesis.cancel();
  };
}

export function useReader(
  host: boolean,
  state: State | undefined,
  silent: boolean,
  // Another sound goes first. What has been read by then is not read again.
  held = false,
) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [uri, select] = useState("");
  const [finished, setFinished] = useState("");
  useEffect(() => {
    if (!host || !window.speechSynthesis || !window.SpeechSynthesisUtterance)
      return;
    const load = () =>
      setVoices(speechSynthesis.getVoices().filter((v) => v.localService));
    load();
    speechSynthesis.addEventListener("voiceschanged", load);
    return () => speechSynthesis.removeEventListener("voiceschanged", load);
  }, [host]);
  const voice = voices.find((v) => v.voiceURI === uri);
  // A vote or a door change can replace the question object mid-sentence.
  const key =
    host && !silent && voice && state?.phase === "question" && state.question
      ? [state.pin, state.index, uri].join(":")
      : "";
  useEffect(() => {
    if (held || (key && key === finished)) return;
    setFinished("");
    if (key && voice && state?.question)
      return read(state.question, voice, () => setFinished(key));
  }, [key, held]);
  return { voices, voice, select, reading: !!key && !held && key !== finished };
}

export function Reader({
  voices,
  voice,
  select,
}: ReturnType<typeof useReader>) {
  if (!voices.length) return null;
  return (
    <label className="live-reader">
      Read aloud
      <select
        value={voice?.voiceURI ?? ""}
        onChange={(e) => select(e.target.value)}
      >
        <option value="">Off</option>
        {voices.map((v) => (
          <option key={v.voiceURI} value={v.voiceURI}>
            {v.lang} · {v.name}
          </option>
        ))}
      </select>
    </label>
  );
}
