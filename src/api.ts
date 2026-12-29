import { randomUUID } from "node:crypto";
import { withoutAnswer } from "./answers.ts";
import { isMoment } from "./assignment.ts";
import { asked, onlyCards } from "./cards.ts";
import {
  isLocalHost,
  type AccountId,
  type HostedIdentity,
  type HostedRequest,
  type LocalIdentity,
} from "./identity.ts";
import { eachOnce } from "./words.ts";
import { isLiveOnly, points, valid } from "./scoring.ts";
import { generate, generateDraft } from "./generate.ts";
import { withoutMeme } from "./meme.ts";
import { mixOrderings } from "./mix.ts";
import { addresses } from "./network.ts";
import { validate } from "./quiz.ts";
import { quizVersion as version } from "./quizVersion.ts";
import type { AsyncQuizStorage } from "./store.ts";
import type { GuestAssignments, HostSessions } from "./submissions.ts";
import { seenAs } from "./text.ts";
import type { Answer, Quiz, Report } from "./types.ts";

type ActionCall = {
  // Unchecked JSON from the network. Each action validates what it uses.
  body: Record<string, any>;
  id: string;
};
type Call = ActionCall & {
  token: string;
  // Sent from the host computer itself, not over the network.
  laptop: boolean;
};
type Reply = { status: number; body: unknown; large?: boolean };
type Action = (call: ActionCall) => Reply | Promise<Reply>;

const reply = (body: unknown): Reply => ({ status: 200, body });
// Can hold photos. The server shares the connection fairly between phones.
const large = (body: unknown): Reply => ({ status: 200, body, large: true });
const fail = (error: string, status = 400): Reply => ({
  status,
  body: { error },
});

const validOperationId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{32}$/.test(id);

function gradeAssignment(quiz: Quiz, name: string, answers: Answer[]): Report {
  let score = 0;
  const rounds = quiz.questions.map((question, i) => {
    const earned = points(question, answers[i], 1);
    score += earned;
    return {
      question,
      participants: 1,
      results: [{ name, answer: eachOnce(answers[i]), points: earned }],
    };
  });
  return {
    title: "Assignment · " + quiz.title,
    date: new Date().toISOString(),
    ranks: [{ name, score }],
    rounds,
  };
}

type HostData = { hostSessions: HostSessions; store: AsyncQuizStorage };

type ApiOptions = HostData & {
  guestSessions: GuestAssignments;
  hosts: Set<string>;
  identity: LocalIdentity;
  secret: string;
  port: () => number;
  now: () => number;
};

function pairingActions(secret: string, hosts: Set<string>) {
  let pairing = { key: "", until: 0 };
  function pair({ laptop, token }: Call) {
    if (!laptop || token !== secret) return fail("Pair from the laptop.", 403);
    pairing = { key: randomUUID(), until: Date.now() + 120000 };
    return reply({ key: pairing.key });
  }
  function redeem({ body }: Call) {
    if (!pairing.key || body.key !== pairing.key || Date.now() > pairing.until)
      return fail("Pairing link expired or already used.", 403);
    pairing.key = "";
    const token = randomUUID();
    hosts.add(token);
    return reply({ token });
  }
  return { pair, redeem };
}

const changedElsewhere = () =>
  fail(
    "Quiz changed on another device. Use Copy quiz to keep this draft, then reload and paste it into a new quiz.",
    409,
  );
const validKey = (key: unknown): key is string =>
  typeof key === "string" && /^[a-zA-Z0-9-]{1,100}$/.test(key);

async function save(
  store: AsyncQuizStorage,
  { body, id }: ActionCall,
): Promise<Reply> {
  let quiz: Quiz;
  try {
    quiz = validate(body.quiz);
  } catch (error) {
    return fail(String(error));
  }
  const { creationId } = body;
  if (
    creationId !== undefined &&
    (!validOperationId(creationId) || quiz.id || body.version !== undefined)
  )
    return fail("Invalid quiz creation ID");
  const key = creationId ?? (quiz.id || id || randomUUID());
  if (!validKey(key)) return fail("Invalid quiz identifier");
  const saved = { ...quiz, id: key };
  const result = await store.saveIfVersion(saved, body.version);
  return result ? reply({ id: key, ...result }) : changedElsewhere();
}

// The list knows a quiz by its stamp. A page that was open while Quiz Night was
// updated from 1.1 sends a version instead.
async function remove(
  store: AsyncQuizStorage,
  { body, id }: ActionCall,
): Promise<Reply> {
  if (!validKey(id)) return fail("Invalid quiz identifier");
  if (!(await store.deleteIfVersion(id, body.stamp, body.version)))
    return changedElsewhere();
  return reply({ id });
}

// One quiz with its photos, and the version that a save has to name.
async function open(store: AsyncQuizStorage, id: string): Promise<Reply> {
  const quiz = await store.get(id);
  return quiz
    ? large({ quiz, version: version(quiz) })
    : fail("Quiz missing. Refresh the library.", 404);
}

function assignmentActions({
  guestSessions: sessions,
  now,
}: Pick<ApiOptions, "guestSessions" | "now">) {
  const closed = () =>
    fail("Assignment closed. The last date has passed.", 410);
  async function task({ id }: ActionCall) {
    const found = await sessions.assignment(id, now);
    if (found === "closed") return closed();
    if (!found) return fail("Assignment closed.", 404);
    return large({
      ...found.quiz,
      until: found.until,
      questions: found.quiz.questions.map(withoutAnswer),
    });
  }
  async function submitAnswers({ id, body }: ActionCall) {
    const found = await sessions.assignment(id);
    if (!found || found === "closed") return fail("Assignment closed.", 404);
    const { quiz } = found;
    const name =
      typeof body.name === "string" ? body.name.trim().slice(0, 30) : "";
    const { answers, attemptId } = body;
    if (attemptId !== undefined && !validOperationId(attemptId))
      return fail("Invalid assignment attempt ID.");
    const report =
      seenAs(name) &&
      Array.isArray(answers) &&
      answers.length === quiz.questions.length &&
      quiz.questions.every((q, i) => valid(q, answers[i]))
        ? gradeAssignment(quiz, name, answers)
        : undefined;
    const score = await sessions.submit(id, attemptId, report, now);
    if (score === "missing") return fail("Assignment closed.", 404);
    if (score === "closed") return closed();
    if (score === "invalid") return fail("Check your name and answers.");
    if (score === null)
      return fail(
        "This attempt was already submitted with different details.",
        409,
      );
    return reply({ score });
  }
  return { task, submitAnswers };
}

async function assign(
  sessions: HostSessions,
  store: AsyncQuizStorage,
  id: string,
) {
  const quiz = await store.get(id);
  if (!quiz) return fail("Quiz missing");
  if (quiz.questions.some(isLiveOnly))
    return fail(
      "Anonymous polls, open answers without names, popular votes and Closest wins are live only. Remove them before assigning.",
    );
  // Title cards are for a room that plays together.
  const questions = asked(quiz.questions).map(withoutMeme);
  if (!questions.length) return fail(onlyCards);
  const key = randomUUID();
  // Answers are graded by their place, so mix once for everyone.
  // The cover is for the library and the lobby.
  const copy = mixOrderings({ ...quiz, questions, image: undefined });
  await sessions.add(key, copy);
  return reply({ id: key });
}

// Without a moment, the assignment stays open until the host closes it.
async function changeLastDate(
  sessions: HostSessions,
  { id, body: { until } }: ActionCall,
) {
  if (until !== null && !isMoment(until))
    return fail("Choose a last date and a time.");
  return (await sessions.setLastDate(id, until))
    ? reply({})
    : fail("Assignment closed.", 404);
}

async function report(sessions: HostSessions, id: string) {
  const found = await sessions.report(id);
  return found ? large(found) : fail("Report unavailable.", 404);
}

// Pages already open during an update still expect full quizzes and versions.
async function libraryQuizzes(
  store: AsyncQuizStorage,
  warnings: string[],
  summaries: boolean,
) {
  if (summaries) return { quizzes: await store.list(warnings) };
  const quizzes = await store.legacyList(warnings);
  return {
    quizzes,
    versions: Object.fromEntries(
      quizzes.map((quiz) => [quiz.id, version(quiz)]),
    ),
  };
}

async function library(
  { hostSessions: sessions, store, now }: HostData & { now: () => number },
  { body }: ActionCall,
  local?: { port: () => number; laptop: boolean },
) {
  const warnings: string[] = [];
  const shelf = await libraryQuizzes(store, warnings, body.summaries === true);
  const saved = await sessions.library(now());
  warnings.push(...saved.warnings);
  return large({
    ...shelf,
    warnings,
    ...(local && {
      addresses: addresses(),
      port: local.port(),
      laptop: local.laptop,
    }),
    reports: saved.reports,
    tasks: saved.tasks,
  });
}

async function generateQuestions({ body }: Call) {
  try {
    if ("settings" in body)
      return reply({ questions: await generateDraft(body.settings) });
    const text = await generate(String(body.topic).slice(0, 500));
    return reply({ text });
  } catch {
    return fail(
      "Could not generate. Run Ollama with a local model and try again.",
    );
  }
}

// These actions share domain behavior across the two API profiles.
type HostAction = (
  call: ActionCall,
  data: HostData & { now: () => number },
) => Reply | Promise<Reply>;
const hostActions = new Map<string, HostAction>([
  ["report", ({ id }, { hostSessions }) => report(hostSessions, id)],
  ["library", (call, data) => library(data, call)],
  ["quiz", ({ id }, { store }) => open(store, id)],
  [
    "cover",
    async ({ id }, { store }) => large({ image: await store.cover(id) }),
  ],
  ["save", (call, { store }) => save(store, call)],
  ["delete", (call, { store }) => remove(store, call)],
  [
    "assign",
    ({ id }, { hostSessions, store }) => assign(hostSessions, store, id),
  ],
  [
    "stop",
    async ({ id }, { hostSessions }) => {
      await hostSessions.stop(id);
      return reply({});
    },
  ],
  ["lastDate", (call, { hostSessions }) => changeLastDate(hostSessions, call)],
]);

export function createApi(options: ApiOptions) {
  const { hosts, identity, secret, port } = options;
  const { pair, redeem } = pairingActions(secret, hosts);
  const { task, submitAnswers } = assignmentActions(options);
  const anyone = new Map<string, (call: Call) => Reply | Promise<Reply>>([
    ["bootstrap", ({ laptop }) => reply({ token: laptop ? secret : "" })],
    ["redeem", redeem],
    ["task", task],
    ["submit", submitAnswers],
  ]);
  const localHostActions = new Map<
    string,
    (call: Call) => Reply | Promise<Reply>
  >([
    ["pair", pair],
    ["network", () => reply({ addresses: addresses(), port: port() })],
    [
      "library",
      (call) => library(options, call, { port, laptop: call.laptop }),
    ],
    ["generate", generateQuestions],
  ]);

  return async (name: string, call: Call): Promise<Reply> => {
    const open = anyone.get(name);
    if (open) return open(call);
    if (!isLocalHost(identity.identify(call.token)))
      return fail("Pair this device again.", 403);
    const local = localHostActions.get(name);
    if (local) return local(call);
    const action = hostActions.get(name);
    return action ? action(call, options) : fail("Unknown action", 404);
  };
}

type HostedApiOptions = Pick<ApiOptions, "guestSessions" | "now"> & {
  identity: HostedIdentity;
  // Bind both adapters to this verified account. An unavailable owner has no data.
  ownerData: (owner: AccountId) => Promise<HostData | undefined>;
};

export function createHostedApi(options: HostedApiOptions) {
  const { identity, ownerData, now } = options;
  const { task, submitAnswers } = assignmentActions(options);
  const guestActions = new Map<string, Action>([
    ["task", task],
    ["submit", submitAnswers],
  ]);
  return async (
    name: string,
    call: ActionCall & HostedRequest,
  ): Promise<Reply> => {
    if (!identity.allowsOrigin(call.origin)) return fail("Access denied.", 403);
    // An anonymous assignment request uses the opaque link alone.
    const guest = guestActions.get(name);
    if (guest && call.credential === undefined) return guest(call);
    const owner = await identity.identifyHost(call);
    if (!owner) return fail("Access denied.", 403);
    if (guest) return guest(call);
    const action = hostActions.get(name);
    if (!action) return fail("Unknown action", 404);
    const data = await ownerData(owner);
    if (!data) return fail("Access denied.", 403);
    return action(call, { ...data, now });
  };
}
