import { useEffect, useRef, useState } from "react";
import { Play, Square, Volume2 } from "lucide-react";
import { usePlayer } from "./player.ts";
import { SteadyButton } from "./SteadyButton.tsx";
import type { State } from "./types.ts";
import "./clip.css";

const Label = ({ playing, text }: { playing: boolean; text: string }) => (
  <>
    {playing ? (
      <Square size={16} fill="currentColor" aria-hidden />
    ) : (
      <Play size={18} aria-hidden />
    )}
    {playing ? "Stop sound" : text}
  </>
);

// For someone who hears it alone, on their own device. Never plays by itself.
export function ClipButton({
  src,
  text = "Play sound",
}: {
  src: string;
  text?: string;
}) {
  const { play, stop, finish, outcomeOf } = usePlayer();
  const outcome = outcomeOf(src);
  const playing = outcome === "playing";
  useEffect(() => stop, [src]);
  return (
    <span className="clip">
      <button
        type="button"
        className="secondary"
        onClick={() => (playing ? finish(src) : play(src))}
      >
        <Label playing={playing} text={text} />
      </button>
      {(outcome === "broken" || outcome === "refused") && (
        <span role="alert">This device could not play the sound.</span>
      )}
    </span>
  );
}

const screenKey = "sound-screen";
const volumeKey = "clip-volume";

// Storage can be blocked. Then a choice lasts until the page is reloaded.
function recall(storage: () => Storage, key: string) {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}
function keep(storage: () => Storage, key: string, value: string) {
  try {
    storage().setItem(key, value);
  } catch {
    // Storage may be blocked. The choice then lasts until a reload.
  }
}

function useVolume(sound: HTMLAudioElement, muted: boolean) {
  const [volume, set] = useState(() =>
    Number(recall(() => localStorage, volumeKey) ?? 100),
  );
  // An iPhone or iPad only listens to its own volume buttons.
  const [adjustable] = useState(() => {
    sound.volume = 0.5;
    return sound.volume === 0.5;
  });
  useEffect(() => {
    sound.muted = muted;
    sound.volume = Math.min(Math.max(volume / 100, 0), 1);
  }, [volume, muted]);
  function change(value: number) {
    set(value);
    keep(() => localStorage, volumeKey, String(value));
  }
  return { volume, change, adjustable };
}

// The sound of a question on the shared screen. It comes from the screen where a
// host has pressed Start quiz or Next question. A reload does not change that.
export function useClip(s: State | undefined, muted: boolean) {
  const { sound, play, stop, finish, outcomeOf } = usePlayer();
  const { ...level } = useVolume(sound, muted);
  const game = useRef(recall(() => sessionStorage, screenKey));
  const src = s?.question?.clip;
  const place = src ? [s.pin, s.index, s.phase].join() : "";
  const asking = !!src && s.phase === "question";
  const opens = asking && game.current === s.pin;
  useEffect(() => {
    if (opens) play(src, place);
    return stop;
  }, [place]);
  // Known before it starts, so that not even one note comes before it.
  const outcome = outcomeOf(place) ?? (opens ? "playing" : undefined);
  function useHere(pin: string) {
    game.current = pin;
    keep(() => sessionStorage, screenKey, pin);
  }
  return {
    ...level,
    outcome,
    playing: outcome === "playing",
    // Another screen may be playing it, and never says when it has ended.
    elsewhere: asking && !opens,
    // Whether there is a sound that a host can play now.
    offered: !!src && (s.phase === "question" || s.phase === "results"),
    playsIn: (pin: string) => game.current === pin,
    // For a click that goes to the next question. Loading nothing is enough for
    // Safari to let this page start a sound without another click.
    ready(pin: string) {
      useHere(pin);
      if (sound.paused) sound.load();
    },
    toggle() {
      if (!src) return;
      useHere(s.pin);
      if (outcome === "playing") finish(place);
      else play(src, place);
    },
  };
}
export type Clip = ReturnType<typeof useClip>;

const failed = ({ outcome }: Clip) =>
  outcome === "refused" || outcome === "broken";

// Says why the room hears nothing, with the way out beside it.
export function ClipNotice({ clip }: { clip: Clip }) {
  if (!clip.offered || !failed(clip)) return null;
  const refused = clip.outcome === "refused";
  return (
    <p role="alert" className="clip">
      {refused
        ? "Your browser held back the sound until you click."
        : "The sound could not be played. The game goes on without it."}
      <button className="secondary" onClick={clip.toggle}>
        <Label playing={false} text={refused ? "Play sound" : "Try again"} />
      </button>
    </p>
  );
}

export function ClipControls({ clip }: { clip: Clip }) {
  const { offered, outcome, playing, toggle, volume, change } = clip;
  if (!offered) return null;
  return (
    <div className="clip clip-controls">
      {!failed(clip) && (
        <SteadyButton
          className="secondary"
          waiting={false}
          screen={String(playing)}
          onClick={toggle}
        >
          <Label
            playing={playing}
            text={outcome ? "Play sound again" : "Play sound"}
          />
        </SteadyButton>
      )}
      {clip.adjustable && (
        <label>
          <Volume2 size={20} aria-hidden />
          <input
            type="range"
            aria-label="Sound volume"
            min={0}
            max={100}
            step={5}
            value={volume}
            onChange={(e) => change(Number(e.target.value))}
          />
        </label>
      )}
    </div>
  );
}

// What there is to wait for, and for whom.
export function loadingText({ pictures = [], listen, me }: State) {
  if (!listen)
    return {
      title: "Loading pictures…",
      hint: "The timer starts when the pictures are ready.",
    };
  if (!pictures.length)
    return me
      ? {
          title: "Get ready to listen…",
          hint: "The sound comes from the shared screen.",
        }
      : {
          title: "Loading the sound…",
          hint: "The timer starts when the sound is ready.",
        };
  return {
    title: "Loading pictures and sound…",
    hint: "The timer starts when they are ready.",
  };
}
