import type { Tune } from "./music.ts";
import type { QuestionBoxView } from "./questionBox.ts";
import type { Animal } from "./animals.ts";

export const kinds = [
  "single",
  "multi",
  "boolean",
  "picture",
  "poll",
  "anonymous",
  "popular",
  "favorites",
  "ends",
  "text",
  "number",
  "order",
  "rating",
  "ratings",
  "cloud",
  "open",
  "spot",
] as const;
// A title card stands between the questions and asks nothing. See src/cards.ts.
export type Kind = (typeof kinds)[number] | "title";
// What a host marks as right: the places of choices, or a text.
export type Key = number[] | string;
// What one player sends. Several words of a cloud are a list of texts.
export type Answer = Key | string[];
export type Motion = "glide" | "pop" | "bounce";
// A draft can lack the photo. A saved quiz cannot.
export type Meme = { image?: string; text: string; motion: Motion };
export type Question = {
  type: Kind;
  prompt: string;
  // What a title card says under its heading.
  text?: string;
  image?: string;
  stepPhoto?: boolean;
  // A sound that the shared screen plays when the question opens.
  clip?: string;
  options: { text: string; image?: string }[];
  correct: Key;
  // Other spellings of a typed answer that are just as right.
  accept?: string[];
  // A number where the nearest guess wins, instead of only the exact one.
  closest?: boolean;
  // What stands at the left and at the right of Between two ends.
  ends?: [string, string];
  // How many words of a cloud each player may send, when it is more than one.
  words?: number;
  // Shows who wrote each open answer.
  named?: boolean;
  // Worth twice as much, and announced as such.
  golden?: boolean;
  seconds: number;
  meme?: Meme;
};
export type Quiz = {
  id: string;
  title: string;
  theme: string;
  music: boolean;
  // Which one, if it is not the first.
  tune?: Tune;
  // Every correct answer earns the same, however fast it was.
  samePoints?: boolean;
  speedMode?: "wide";
  // Nobody sees totals or places before the podium.
  secret?: boolean;
  // The cover. It has the name of every other photo, and is stored like them.
  image?: string;
  questions: Question[];
};
// A quiz as the library lists it, without its photos.
export type QuizSummary = Pick<Quiz, "id" | "title" | "theme"> & {
  // How many there are, without title cards.
  questions: number;
  // Changes when the saved quiz does.
  stamp: string;
  // Whether there is one to ask for.
  cover?: true;
};
export type Rank = {
  name: string;
  score: number;
  // Reports up to 1.1.0 have none.
  animal?: Animal;
  movement?: number;
  streak?: number;
};
// Players who share a score, beside their own.
export type Team = {
  name: string;
  // What the members earned on average, not rounded.
  score: number;
  movement?: number;
  // The names of the players.
  members: string[];
};
export type Result = {
  // Taken off the screens by a host. Of several words, only these, as people
  // read them.
  hidden?: boolean | string[];
  answer: Answer;
  name?: string;
  points: number;
  elapsedMs?: number;
};
export type Report = {
  title: string;
  date: string;
  ranks: Rank[];
  // Only from games with teams, the best one first.
  teams?: Team[];
  rounds: {
    question: Question;
    results: Result[];
    participants?: number;
    skipped?: true;
  }[];
};
export type State = {
  questionBox?: QuestionBoxView | null;
  cheersOff?: boolean;
  serverTime?: number;
  pin: string;
  title: string;
  theme: string;
  music: boolean;
  tune?: Tune;
  samePoints?: boolean;
  speedMode?: "wide";
  secret?: boolean;
  phase:
    | "lobby"
    | "loading"
    | "golden"
    | "question"
    | "locked"
    | "spotlight"
    | "results"
    | "card"
    | "finished";
  // The place in the quiz, title cards included. Messages refer to it.
  index: number;
  // How many title cards there are up to here, which have no number.
  cards?: number;
  // A title card comes next, instead of a question or the podium.
  cardNext?: boolean;
  // Questions only.
  total: number;
  question?: Question;
  deadline: number;
  pictures?: string[];
  // Where the shared screen finds the sound of the question that it loads.
  clip?: string;
  // The question has a sound. That is all that phones get of it.
  listen?: boolean;
  waiting?: number;
  ranks: Rank[];
  // Only when the host has turned teams on.
  teams?: Team[];
  count: number;
  // The host lets nobody new in.
  closed?: boolean;
  // Questions have no clock. They end when everyone has answered.
  untimed?: boolean;
  // Seconds that the results stay up in a game that moves on by itself.
  auto?: number;
  paused?: boolean;
  // Why such a game stopped. Only hosts can do something about it.
  problem?: string;
  // The address of the picture behind the lobby on the shared screen.
  cover?: string;
  // Answers that a host has approved since the results came up. Hosts only.
  approved?: string[];
  hasHiddenWords?: boolean;
  results?: Result[];
  participants?: number;
  voted?: boolean;
  myCorrect?: boolean;
  previousOrder?: string[];
  me?: Rank;
};
