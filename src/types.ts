export const kinds = [
  "single",
  "multi",
  "boolean",
  "picture",
  "poll",
  "anonymous",
  "popular",
  "text",
  "number",
  "order",
  "rating",
  "cloud",
] as const;
export type Kind = (typeof kinds)[number];
export type Answer = number[] | string;
export type Motion = "glide" | "pop" | "bounce";
// A draft can lack the photo. A saved quiz cannot.
export type Meme = { image?: string; text: string; motion: Motion };
export type Question = {
  type: Kind;
  prompt: string;
  image?: string;
  stepPhoto?: boolean;
  // A sound that the shared screen plays when the question opens.
  clip?: string;
  options: { text: string; image?: string }[];
  correct: Answer;
  // Other spellings of a typed answer that are just as right.
  accept?: string[];
  // A number where the nearest guess wins, instead of only the exact one.
  closest?: boolean;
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
  // Every correct answer earns the same, however fast it was.
  samePoints?: boolean;
  // Nobody sees totals or places before the podium.
  secret?: boolean;
  questions: Question[];
};
// A quiz as the library lists it, without its photos.
export type QuizSummary = Pick<Quiz, "id" | "title" | "theme"> & {
  // How many there are.
  questions: number;
  // Changes when the saved quiz does.
  stamp: string;
};
export type Rank = {
  name: string;
  score: number;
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
  hidden?: boolean;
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
  cheersOff?: boolean;
  serverTime?: number;
  pin: string;
  title: string;
  theme: string;
  music: boolean;
  samePoints?: boolean;
  secret?: boolean;
  phase:
    | "lobby"
    | "loading"
    | "golden"
    | "question"
    | "locked"
    | "spotlight"
    | "results"
    | "finished";
  index: number;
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
