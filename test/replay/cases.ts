import { readFileSync } from "node:fs";
import type { Answer, Kind, Question, Quiz } from "../../src/types.ts";
import { samples, toAnswer } from "../settings.ts";
import { mp3, soundUrl } from "../sound.ts";

const legacy = JSON.parse(
  readFileSync(new URL("legacy-v1.json", import.meta.url), "utf8"),
);
export const quiz = legacy.quiz as Quiz;
export const version: number = legacy.version;

type Round = { question: Question; answers: Answer[] };
type Step = { do: string; [name: string]: unknown };

function round(type: Exclude<Kind, "title">): Round {
  const { question: sample, right, wrong } = samples[type];
  const question: Question = {
    type,
    prompt: "Replay " + type,
    options: [],
    correct: [],
    seconds: 20,
    ...sample,
  };
  if (type === "single") {
    question.golden = true;
    question.clip = soundUrl("mpeg", mp3(3));
  }
  if (type === "cloud") question.words = 2;
  if (type === "open") question.named = true;
  return {
    question,
    answers: [
      toAnswer(question, right),
      type === "cloud" ? ["Moon", "Star"] : toAnswer(question, right),
      toAnswer(question, wrong),
    ],
  };
}

function roundSteps({ question, answers }: Round, index: number): Step[] {
  const steps: Step[] = [];
  if (
    question.image ||
    question.clip ||
    question.options.some((o) => o.image)
  ) {
    for (const dev of [0, 1, 2, 3, 4]) steps.push({ do: "ready", dev, index });
  }
  if (question.golden) steps.push({ do: "wait", ms: 2600 });
  steps.push({ do: "wait", ms: 250 });
  for (const [i, answer] of answers.entries()) {
    if (i === 2 && question.type === "number") continue;
    steps.push({ do: "vote", dev: i + 2, index, answer });
  }
  if (question.type === "single") {
    steps.push({ do: "drop", dev: 2 }, { do: "rejoin", dev: 2, player: 0 });
  }
  steps.push(
    question.type === "number"
      ? { do: "wait", ms: 20000 }
      : { do: "next", dev: 0, index, phase: "question" },
    { do: "wait", ms: 3900 },
  );
  return [...steps, ...resultSteps(question, index)];
}

function resultSteps(question: Question, index: number): Step[] {
  const steps: Step[] = [];
  if (question.type === "text") {
    steps.push(
      {
        do: "approve",
        dev: 0,
        index,
        phase: "results",
        answer: "fox",
        approved: true,
      },
      { do: "pause", dev: 0, paused: true },
      { do: "wait", ms: 6000 },
      { do: "pause", dev: 0, paused: false },
    );
  }
  if (question.type === "cloud" || question.type === "open") {
    steps.push(
      {
        do: "raw",
        dev: 0,
        event: "moderate",
        args: [
          {
            pin: "$pin",
            index,
            phase: "results",
            word: question.type === "cloud" ? "Moon" : "The moon",
          },
        ],
      },
      { do: "drop", dev: 3 },
      { do: "rejoin", dev: 3, player: 1 },
    );
  }
  steps.push({ do: "next", dev: 0, index, phase: "results" });
  return steps;
}

export function evening(full: boolean) {
  const types = full
    ? (Object.keys(samples) as Exclude<Kind, "title">[])
    : (["single", "text", "cloud"] as const);
  const rounds = types.map(round);
  const card: Question = {
    type: "title",
    options: [],
    correct: [],
    prompt: "Synthetic opening",
    seconds: 20,
  };
  return {
    do: "session",
    quizzes: [
      {
        ...quiz,
        id: "mixed",
        title: "Replay evening",
        secret: true,
        samePoints: !full,
        questions: [card, ...rounds.map((r) => r.question)],
      },
    ],
    steps: [
      { do: "start", dev: 0, id: "mixed" },
      { do: "resume", dev: 1 },
      { do: "pace", dev: 0, index: 0, phase: "lobby", seconds: 5 },
      ...["Ari", "Bo", "Cy"].map((name, i) => ({
        do: "join",
        dev: i + 2,
        name,
      })),
      { do: "next", dev: 0, index: 0, phase: "lobby" },
      { do: "next", dev: 0, index: 0, phase: "card" },
      ...rounds.flatMap((r, i) => roundSteps(r, i + 1)),
    ],
  };
}

export const storage = {
  do: "storage",
  steps: [
    {
      do: "create",
      quiz: { ...quiz, questions: [{ ...quiz.questions[0], correct: "16" }] },
    },
    { do: "assign", slot: 0 },
    {
      do: "submit",
      slot: 0,
      name: "Ari",
      answers: ["16"],
      attempt: "a".repeat(32),
    },
    { do: "restart" },
    {
      do: "submit",
      slot: 0,
      name: "Ari",
      answers: ["16"],
      attempt: "a".repeat(32),
    },
    { do: "lastDate", slot: 0, until: Date.parse("2030-01-02T03:04:00.000Z") },
    {
      do: "edit",
      slot: 0,
      quiz: {
        ...quiz,
        title: "Retitled archive",
        questions: [{ ...quiz.questions[0], correct: "16" }],
      },
    },
    { do: "restart" },
    { do: "request", action: "report", body: { id: "1" } },
    {
      do: "edit",
      stale: true,
      slot: 0,
      status: 409,
      quiz: {
        ...quiz,
        title: "Stale edit",
        questions: [{ ...quiz.questions[0], correct: "16" }],
      },
    },
  ],
};
