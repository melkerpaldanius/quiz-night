import type { State } from "./types.ts";

// What hosts can choose from. The first one is that of quizzes without a choice.
export const tuneNames = {
  owl: "Night owl",
  moon: "Moonlight",
  firefly: "Fireflies",
};
export type Tune = keyof typeof tuneNames;

// Frequencies in Hz, played one after the other, and the time between them.
export type Score = {
  notes: number[];
  ms: number;
  volume: number;
  loop: boolean;
};

const tunes: Record<Tune, Pick<Score, "notes" | "ms">> = {
  owl: { notes: [262, 330, 392, 523, 494, 392, 330, 294], ms: 440 },
  moon: { notes: [220, 330, 440, 523, 440, 330, 247, 330], ms: 520 },
  firefly: { notes: [523, 659, 784, 659, 587, 698, 880, 698], ms: 320 },
};
const drums = [165, 165, 185, 185, 196, 220, 247, 277, 294, 330, 349, 392];
const fanfare = [392, 494, 587, 784];

// What the shared screen plays now. Nothing while pictures load, and nothing
// under the results, so that the room can talk.
export function scoreFor(
  phase: State["phase"],
  tune: Tune = "owl",
): Score | undefined {
  const { notes, ms } = tunes[tune];
  switch (phase) {
    case "lobby":
      return { notes, ms: ms * 1.5, volume: 0.03, loop: true };
    case "question":
      return { notes, ms, volume: 0.08, loop: true };
    case "golden":
    case "card":
    case "spotlight":
      return { notes: fanfare, ms: 150, volume: 0.08, loop: false };
    case "locked":
      return { notes: drums, ms: 109, volume: 0.035, loop: false };
    case "finished":
      return {
        notes: [...fanfare, 659, 784, 988, 1175],
        ms: 150,
        volume: 0.08,
        loop: false,
      };
    case "loading":
    case "results":
      return undefined;
    default:
      return phase satisfies never;
  }
}
