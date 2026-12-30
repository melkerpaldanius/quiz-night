import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { Server } from "socket.io";
import type { LiveReportResult } from "../src/liveReport.ts";
import { games } from "../src/game.ts";
import { localPrincipal } from "../src/identity.ts";
import type { Question, Quiz, Report, State } from "../src/types.ts";
import { item } from "./question.ts";

type Reply = {
  error?: string;
  pin?: string;
  token?: string;
  myCorrect?: boolean;
};
type Handler = (body: object, ack: (reply: Reply) => void) => void;
type Setup = {
  photos?: Parameters<typeof games>[3];
  quiz?: Partial<Quiz>;
  getQuiz?: Parameters<typeof games>[1];
  save?: (
    report: Report,
    key: string,
  ) => LiveReportResult | void | Promise<LiveReportResult | void>;
  // No time at all, unless a test sets it or asks for that of a real evening.
  timings?: Parameters<typeof games>[4] | "real";
  runtime?: Parameters<typeof games>[5];
  pinLeases?: Parameters<typeof games>[7];
  // What a host chooses beside Start game.
  start?: { mix?: unknown; untimed?: unknown };
};

export const position = ({ index, phase }: State) => ({ index, phase });

const quizOf = (questions: Question[], settings?: Partial<Quiz>): Quiz => ({
  id: "rules",
  title: "Rules",
  theme: "#005050",
  music: false,
  ...settings,
  questions,
});

function recordReports(reports: Report[], save: Setup["save"]) {
  return (report: Report, key: string) => {
    const record = (outcome: LiveReportResult | void): LiveReportResult => {
      const result = outcome ?? { status: "committed", id: key };
      if (result.status === "committed") reports.push(report);
      return result;
    };
    const result = save?.(report, key);
    return result instanceof Promise ? result.then(record) : record(result);
  };
}

// Plays against the game rules directly, without a server or a network.
export function room(
  questions: Question[] = [item()],
  { photos, quiz: settings, getQuiz, save, timings, start, runtime, pinLeases }: Setup = {},
) {
  const quiz = quizOf(questions, settings);
  const reports: Report[] = [];
  let connect: (socket: object) => void = () => {};
  const io = {
    httpServer: { once() {} },
    on: (_event: string, run: typeof connect) => (connect = run),
  };
  const lobby = games(
    io as unknown as Server,
    getQuiz ?? (() => quiz),
    recordReports(reports, save),
    photos,
    timings === "real"
      ? undefined
      : (timings ?? { goldenMs: 0, lockedMs: 0, spotlightMs: 0 }),
    runtime,
    undefined,
    pinLeases,
  );
  function device(host = false) {
    const handlers = new Map<string, Handler>();
    const screen: { state?: State; log: State[]; events: [string, any][] } = {
      log: [],
      events: [],
    };
    connect({
      id: String(Math.random()),
      data: { principal: localPrincipal(host) },
      on: (event: string, run: Handler) => handlers.set(event, run),
      emit: (event: string, state: State) => {
        // Socket.IO serializes at once. Later changes must not leak in.
        screen.events.push([event, structuredClone(state)]);
        // Fold both messages into one view, as src/Live.tsx does.
        if (event === "progress") screen.state = { ...screen.state!, ...state };
        if (event !== "state") return;
        screen.state = state;
        screen.log.push(state);
      },
    });
    function send(event: string, body: object) {
      let reply: Reply = {};
      handlers.get(event)!(body, (ack) => (reply = ack));
      return reply;
    }
    const sendAsync = (event: string, body: object) =>
      new Promise<Reply>((resolve) => handlers.get(event)!(body, resolve));
    // A message from a client that does not wait for a reply.
    const tell = (event: string, body: object) =>
      (handlers.get(event) as (body: object) => void)(body);
    const drop = () => handlers.get("disconnect")!({}, () => {});
    return { screen, send, sendAsync, tell, drop };
  }
  return { ...lobby, device, reports, start };
}

type Room = ReturnType<typeof room>;

// A host and a phone per name, with what a host does most.
export function party({ device, reports, start }: Room, ...names: string[]) {
  const host = device(true);
  const pin = host.send("start", { id: "rules", ...start }).pin!;
  const phones = names.map((name) => {
    const phone = device();
    const { token } = phone.send("join", { pin, name });
    return { ...phone, name, token };
  });
  const state = () => host.screen.state!;
  const control = (event: string, more: object = {}, from = host) =>
    from.send(event, { pin, ...position(state()), ...more });
  function next() {
    assert.equal(control("next").error, undefined);
  }
  // Asks the next question, takes an answer per phone and shows the results.
  async function play(...answers: (Question["correct"] | undefined)[]) {
    next();
    await untilPhase(state, "question");
    const replies = answers.map((answer, i) =>
      answer === undefined
        ? undefined
        : phones[i].send("vote", { index: state().index, answer }),
    );
    next();
    await untilPhase(state, "results");
    return replies;
  }
  return { device, reports, host, pin, phones, state, control, next, play };
}

// Votes and arrivals are gathered for a moment before they are sent, so wait for
// what they should change. `detail` tells what a wait that failed saw last.
export async function until(
  ready: () => boolean,
  timeoutMs = 5_000,
  detail?: () => string,
) {
  const deadline = performance.now() + timeoutMs;
  if (ready()) return;
  while (performance.now() < deadline) {
    await delay(1);
    if (performance.now() < deadline && ready()) return;
  }
  const more = detail ? `: ${detail()}` : "";
  assert.fail(`Condition was not met within ${timeoutMs} ms${more}`);
}

type Phase = State["phase"];
// Asked again at every check. A screen that has heard nothing yet has no state.
type Latest = () => State | undefined;

function lastSeen(state?: State) {
  if (!state) return "no state has arrived";
  const seen = `last seen "${state.phase}"`;
  // The lobby comes before the first question, whatever its index says.
  return state.phase === "lobby" ? seen : `${seen} at index ${state.index}`;
}

function untilSeen(
  latest: Latest,
  wanted: string,
  ready: (phase: Phase) => boolean,
  timeoutMs?: number,
) {
  let state: State | undefined;
  const check = () => {
    state = latest();
    return !!state && ready(state.phase);
  };
  return until(check, timeoutMs, () => `wanted ${wanted}, ${lastSeen(state)}`);
}

export const untilPhase = (latest: Latest, phase: Phase, timeoutMs?: number) =>
  untilSeen(latest, `"${phase}"`, (now) => now === phase, timeoutMs);

export const untilPhaseEnds = (
  latest: Latest,
  phase: Phase,
  timeoutMs?: number,
) =>
  untilSeen(latest, `the end of "${phase}"`, (now) => now !== phase, timeoutMs);
