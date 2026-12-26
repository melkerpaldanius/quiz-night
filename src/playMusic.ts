import type { Score } from "./music.ts";

function playNote(context: AudioContext, frequency: number, volume: number) {
  const osc = context.createOscillator(),
    gain = context.createGain();
  osc.frequency.value = frequency;
  osc.connect(gain).connect(context.destination);
  gain.gain.value = volume;
  gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.36);
  osc.start();
  osc.stop(context.currentTime + 0.38);
}

// Plays until it is stopped with the function that it returns, or to the end.
export function playMusic(
  context: AudioContext,
  { notes, ms, volume, loop }: Score,
  onEnd?: () => void,
) {
  let step = 0;
  function play() {
    if (!loop && step === notes.length) {
      clearInterval(id);
      onEnd?.();
      return;
    }
    playNote(context, notes[step++ % notes.length], volume);
  }
  const id = setInterval(play, ms);
  play();
  return () => clearInterval(id);
}
