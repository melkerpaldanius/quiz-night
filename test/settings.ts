import {
  kinds,
  type Answer,
  type Kind,
  type Question,
  type Quiz,
} from "../src/types.ts";
import { cover, everyRow, groupsOf, type Row } from "./pairs.ts";

// The settings that can meet in one game. test/settings.test.ts plays them in
// combinations. Each also has tests of its own, which are named here. A new
// setting is a new line, and a change to what `quizFor` or the game does.
export const factors = {
  // scoring, choices, text-answers, spot, popular, favorites, ends, ratings
  type: kinds,
  // A choice that only one type has. See `rules`.
  // closest, notes, several-words
  detail: ["usual", "closest", "named", "several words"],
  // golden, game-rules
  golden: ["plain", "golden"],
  // game-rules
  points: ["for speed", "wide speed", "the same"],
  // secrecy, game-rules
  standings: ["open", "secret"],
  // Chosen beside Start game or in the lobby.
  // mix, game-rules
  order: ["as written", "mixed"],
  // untimed
  clock: ["timed", "untimed"],
  // self-running
  pace: ["by the host", "by itself"],
  // teams, team-play
  teams: ["alone", "in teams"],
  // What happens around the question.
  // game, team-play, host-control, approval, game-rules
  event: ["nothing", "reconnect", "late", "skip", "approve", "hide"],
} as const;
export type Settings = Row<typeof factors>;

const opinions = "poll anonymous favorites ends rating ratings cloud open";

// Combinations that the app does not have, and why.
export const rules: { why: string; allows: (row: Settings) => boolean }[] = [
  {
    why: "The nearest guess can only win a number question.",
    allows: ({ type, detail }) => detail !== "closest" || type === "number",
  },
  {
    why: "Only open answers can show who wrote them.",
    allows: ({ type, detail }) => detail !== "named" || type === "open",
  },
  {
    why: "Only a word cloud takes several words.",
    allows: ({ type, detail }) =>
      detail !== "several words" || type === "cloud",
  },
  {
    why: "A question without points cannot be golden.",
    allows: ({ type, golden }) =>
      golden === "plain" || !opinions.split(" ").includes(type),
  },
  {
    why: "A host can only approve a typed answer.",
    allows: ({ type, event }) => event !== "approve" || type === "text",
  },
  {
    why: "A host can only hide what players wrote.",
    allows: ({ type, event }) =>
      event !== "hide" || type === "cloud" || type === "open",
  },
];

// Three settings that touch the same points, screens or answers. Every pair is
// covered anyway.
export const riskyTriples: (keyof Settings)[][] = [
  ["teams", "golden", "event"],
  ["standings", "pace", "event"],
  ["type", "order", "points"],
  ["type", "teams", "standings"],
  ["clock", "pace", "event"],
];

type Mask = {
  why: string;
  by: (row: Settings) => boolean;
  hides: (group: string[]) => boolean;
};
// What one value hides of the others. A golden popular vote that is skipped
// tells nothing about golden popular votes, so another row has to play one.
export const masks: Mask[] = [
  {
    why: "Nobody sees the answer to a skipped question, or gets points for it.",
    by: ({ event }) => event === "skip",
    hides: (group) => !group.includes("event"),
  },
  {
    why: "With a choice of its own, a type has other rules than usual.",
    by: ({ detail }) => detail !== "usual",
    hides: (group) => group.includes("type") && !group.includes("detail"),
  },
  {
    why: "Without a clock, everyone gets the same points anyway.",
    by: ({ clock }) => clock === "untimed",
    hides: (group) => group.includes("points") && !group.includes("clock"),
  },
];
export const shows = (row: Settings, group: string[]) =>
  !masks.some(({ by, hides }) => by(row) && hides(group));

export const isAllowed = (row: Settings) =>
  rules.every(({ allows }) => allows(row));
export const allowed = everyRow(factors).filter(isAllowed);
export const pairs = groupsOf(Object.keys(factors), 2);
export const groups = [...pairs, ...riskyTriples];
export const chosen = cover(allowed, groups, shows);

// What a player means, whatever the order on the screen: names of answers, a
// value for each name, or what was typed or tapped.
type Meaning = string[] | Record<string, number> | { sent: Answer };
type Sample = {
  question: Partial<Question>;
  right: Meaning;
  // For an opinion, simply another one.
  wrong: Meaning;
};

const photo =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const animals = ["Owl", "Fox", "Bat", "Elk"];
const options = animals.map((text) => ({ text }));
const choice = { right: ["Owl"], wrong: ["Fox"] };
const written = (right: Answer, wrong: Answer, correct: string | [] = []) => ({
  question: { correct },
  right: { sent: right },
  wrong: { sent: wrong },
});

// A type without a sample does not compile.
export const samples: Record<Exclude<Kind, "title">, Sample> = {
  single: { question: { options, correct: [0] }, ...choice },
  multi: {
    question: { options, correct: [0, 1] },
    right: ["Owl", "Fox"],
    wrong: ["Owl"],
  },
  boolean: {
    question: { options: [{ text: "True" }, { text: "False" }], correct: [0] },
    right: ["True"],
    wrong: ["False"],
  },
  picture: {
    question: {
      options: animals.map((text) => ({ text, image: photo })),
      correct: [0],
    },
    ...choice,
  },
  order: {
    question: { options, correct: [0, 1, 2, 3] },
    right: animals,
    wrong: animals.toReversed(),
  },
  text: written("owl", "fox", "Owl"),
  number: written("-7.5", "3", "-7.5"),
  spot: {
    question: { image: photo, correct: [1000, 2000, 500, 10_000, 10_000] },
    right: { sent: [1100, 2100] },
    wrong: { sent: [9000, 9000] },
  },
  poll: { question: { options }, ...choice },
  anonymous: { question: { options }, ...choice },
  popular: { question: { options }, ...choice },
  favorites: {
    question: { options },
    right: animals,
    wrong: animals.toReversed(),
  },
  ends: {
    question: { options, ends: ["Beach", "Mountains"] },
    right: { Owl: 0, Fox: 3, Bat: 5, Elk: 10 },
    wrong: { Owl: 10, Fox: 5, Bat: 3, Elk: 0 },
  },
  ratings: {
    question: { options },
    right: { Owl: 5, Fox: 4, Bat: 0, Elk: 1 },
    wrong: { Owl: 1, Fox: 0, Bat: 5, Elk: 2 },
  },
  rating: written([5], [2]),
  cloud: written("Moon", "Sun"),
  open: written("The moon", "The sun"),
};

export const target = "The question with the settings";
export const followUp = "A plain question beside it";

const base = { options: [], correct: [], seconds: 20 };

// The question with the settings, and a plain one that would show what is left
// over from it.
export function quizFor(row: Settings): Quiz {
  const { type, detail, golden, points, standings } = row;
  const question: Question = {
    ...base,
    type,
    prompt: target,
    ...samples[type].question,
    ...(golden === "golden" && { golden: true }),
    ...(detail === "closest" && { closest: true }),
    ...(detail === "named" && { named: true }),
    ...(detail === "several words" && { words: 3 }),
    meme: { image: photo, text: "Not for phones", motion: "pop" },
  };
  const plain = { type: "single", prompt: followUp, options, correct: [0] };
  return {
    id: "rules",
    title: "Every setting",
    theme: "#005050",
    music: false,
    ...(points === "the same" && { samePoints: true }),
    ...(points === "wide speed" && { speedMode: "wide" }),
    ...(standings === "secret" && { secret: true }),
    questions: [question, { ...base, ...plain } as Question],
  };
}

// The words that a cloud with several takes. Other answers stay as they are.
export function meant({ type, detail }: Settings, right: boolean): Meaning {
  if (detail === "several words")
    return { sent: right ? ["Moon", "Star"] : ["Sun", "Star"] };
  // Near the key and nearer than anyone else, but not the key itself.
  if (detail === "closest") return { sent: right ? "-7" : "3" };
  return samples[type][right ? "right" : "wrong"];
}

const isSent = (meaning: Meaning): meaning is { sent: Answer } =>
  "sent" in meaning;

// What the phone sends for it, when the answers are shown in this order.
export function toAnswer({ options }: Question, meaning: Meaning): Answer {
  if (Array.isArray(meaning))
    return meaning.map((name) => options.findIndex((o) => o.text === name));
  if (isSent(meaning)) return meaning.sent;
  return options.map(({ text }) => meaning[text]);
}

// And back again, to compare screens and reports that have different orders.
export function toMeaning(
  { options }: Question,
  answer: Answer,
  like: Meaning,
): Meaning {
  if (Array.isArray(like))
    return (answer as number[]).map((i) => options[i].text);
  if (isSent(like)) return { sent: answer };
  return Object.fromEntries(
    options.map(({ text }, i) => [text, (answer as number[])[i]]),
  );
}
