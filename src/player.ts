import { useEffect, useRef, useState } from "react";
import { loadSound } from "./pictureLoad.ts";

// Refused means that the browser wants a click first.
type Outcome = "playing" | "done" | "refused" | "broken";

// Two sounds at once are noise, so a new one ends the one before it.
let latest: HTMLAudioElement | undefined;

// Plays one sound at a time. `place` tells where it belongs, such as a question,
// so that what happened to a sound says nothing about the next one.
export function usePlayer() {
  // Safari allows sound per element. The one that a click has started may go on
  // with other sounds, so a page keeps the same one.
  const [sound] = useState(() => new Audio());
  const [last, report] = useState<{ place: string; outcome: Outcome }>();
  const attempt = useRef<AbortController>(undefined);
  function stop() {
    attempt.current?.abort();
    sound.pause();
  }
  function play(src: string, place = src) {
    stop();
    latest?.pause();
    latest = sound;
    const { signal } = (attempt.current = new AbortController());
    const tell = (outcome: Outcome) => {
      if (!signal.aborted) report({ place, outcome });
    };
    const begin = (data: string) => {
      signal.throwIfAborted();
      sound.src = data;
      sound.onended = () => tell("done");
      // Something else can pause it too, such as a button on a headset. The
      // message of an earlier pause can still be on its way.
      sound.onpause = () => sound.paused && tell("done");
      sound.onerror = () => tell("broken");
      return sound.play();
    };
    tell("playing");
    // Without a wait where possible, because a click does not count for long.
    const started = src.startsWith("data:")
      ? begin(src)
      : loadSound(src, signal).then(begin);
    started.catch((e: Error) =>
      tell(e.name === "NotAllowedError" ? "refused" : "broken"),
    );
  }
  function finish(place: string) {
    stop();
    report({ place, outcome: "done" });
  }
  useEffect(() => stop, []);
  const outcomeOf = (place: string) =>
    last?.place === place ? last.outcome : undefined;
  return { sound, play, stop, finish, outcomeOf };
}
