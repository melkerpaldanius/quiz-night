import type { Meme, Motion, Question } from "./types.ts";

// The ways a meme can move across the shared screen, as the editor names them.
export const memeMotions: Record<Motion, string> = {
  glide: "Glide past",
  pop: "Pop up",
  bounce: "Bounce around",
};

export const isEmptyMeme = ({ image, text }: Meme) => !image && !text.trim();

// Long enough to read the quote while it moves.
export const memeSeconds = (text: string) => 6 + text.length / 20;

// People read the results before a meme starts on the shared screen.
export const memeDelay = 1.5;

// How long the results have to stay up for the whole meme. Its photo needs a
// moment to load.
export const memeTime = (text: string) => memeDelay + memeSeconds(text) + 1;

// For everyone who must not see the meme, or not yet.
export function withoutMeme({ meme: _, ...question }: Question): Question {
  return question;
}
