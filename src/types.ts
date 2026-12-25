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
export type Question = {
  type: Kind;
  prompt: string;
  image?: string;
  options: { text: string; image?: string }[];
  correct: Answer;
  seconds: number;
};
export type Quiz = {
  id: string;
  title: string;
  theme: string;
  music: boolean;
  questions: Question[];
};
export type Rank = {
  name: string;
  score: number;
  movement?: number;
  streak?: number;
};
export type Result = {
  answer: Answer;
  name?: string;
  points: number;
  elapsedMs?: number;
};
export type Report = {
  title: string;
  date: string;
  ranks: Rank[];
  rounds: { question: Question; results: Result[]; participants?: number }[];
};
export type State = {
  serverTime?: number;
  pin: string;
  title: string;
  theme: string;
  music: boolean;
  phase:
    | "lobby"
    | "loading"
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
  waiting?: number;
  ranks: Rank[];
  count: number;
  results?: Result[];
  participants?: number;
  voted?: boolean;
  myCorrect?: boolean;
  previousOrder?: string[];
  me?: Rank;
};
