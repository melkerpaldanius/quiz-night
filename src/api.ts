import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withoutAnswer } from "./answers.ts";
import { isMoment, isOver } from "./assignment.ts";
import { isLiveOnly, points, valid } from "./scoring.ts";
import { generate, generateDraft } from "./generate.ts";
import { withoutMeme } from "./meme.ts";
import { mixOrderings } from "./mix.ts";
import { addresses } from "./network.ts";
import { validate } from "./quiz.ts";
import { UnreadableSnapshot, type Store } from "./store.ts";
import {
  addAssignment,
  assignmentWriter,
  lastDate,
  listAssignments,
  setLastDate,
} from "./submissions.ts";
import { seenAs } from "./text.ts";
import type { Answer, Quiz, Report } from "./types.ts";

type Call = {
  // Unchecked JSON from the network. Each action validates what it uses.
  body: Record<string, any>;
  id: string;
  token: string;
  // Sent from the host computer itself, not over the network.
  laptop: boolean;
};
type Reply = { status: number; body: unknown; large?: boolean };
type Action = (call: Call) => Reply | Promise<Reply>;

const reply = (body: unknown): Reply => ({ status: 200, body });
// Can hold photos. The server shares the connection fairly between phones.
const large = (body: unknown): Reply => ({ status: 200, body, large: true });
const fail = (error: string, status = 400): Reply => ({
  status,
  body: { error },
});

const validOperationId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{32}$/.test(id);

const version = (q?: Quiz) =>
  q ? createHash("sha256").update(JSON.stringify(q)).digest("hex") : undefined;

function gradeAssignment(quiz: Quiz, name: string, answers: Answer[]): Report {
  let score = 0;
  const rounds = quiz.questions.map((question, i) => {
    const earned = points(question, answers[i], 1);
    score += earned;
    return {
      question,
      participants: 1,
      results: [{ name, answer: answers[i], points: earned }],
    };
  });
  return {
    title: "Assignment · " + quiz.title,
    date: new Date().toISOString(),
    ranks: [{ name, score }],
    rounds,
  };
}

type ApiOptions = {
  db: DatabaseSync;
  store: Store;
  save: (report: Report) => void;
  hosts: Set<string>;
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

// Saves a quiz, or deletes one when there is none to save.
function change(
  store: Store,
  quiz: Quiz | undefined,
  { body, id }: Call,
): Reply {
  const { creationId } = body;
  if (
    creationId !== undefined &&
    (!validOperationId(creationId) ||
      !quiz ||
      quiz.id ||
      body.version !== undefined)
  )
    return fail("Invalid quiz creation ID");
  const key = creationId ?? (quiz?.id || id || randomUUID());
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(key))
    return fail("Invalid quiz identifier");
  const current = version(store.get(key));
  const saved = quiz && { ...quiz, id: key };
  // The reply to the same request may have been lost. What it asked for is
  // already so, and only something else is a conflict.
  if (current === version(saved)) return reply({ id: key, version: current });
  if (current !== body.version)
    return fail(
      "Quiz changed on another device. Use Copy quiz to keep this draft, then reload and paste it into a new quiz.",
      409,
    );
  if (!saved) {
    store.delete(key);
    return reply({ id: key });
  }
  store.save(saved);
  return reply({ id: key, version: version(saved) });
}

// A refused quiz is the host's to fix. Storage errors are not.
function refusing(work: () => Reply): Reply {
  try {
    return work();
  } catch (e) {
    if (e instanceof UnreadableSnapshot) throw e;
    if (e instanceof Error && "code" in e) throw e;
    return fail(String(e));
  }
}

function assignmentActions({ db, store, save, now }: ApiOptions) {
  const { submit, isSaved } = assignmentWriter(db, save);
  const isClosed = (id: string) => isOver(lastDate(db, id), now());
  const closed = () =>
    fail("Assignment closed. The last date has passed.", 410);
  function assignment(id: string) {
    const row = db.prepare("SELECT body FROM tasks WHERE id=?").get(id);
    return row && store.decode<Quiz>(String(row.body));
  }

  function task({ id }: Call) {
    if (isClosed(id)) return closed();
    const quiz = assignment(id);
    if (!quiz) return fail("Assignment closed.", 404);
    return large({
      ...quiz,
      until: lastDate(db, id),
      questions: quiz.questions.map(withoutAnswer),
    });
  }
  function submitAnswers({ id, body }: Call) {
    const quiz = assignment(id);
    if (!quiz) return fail("Assignment closed.", 404);
    const name =
      typeof body.name === "string" ? body.name.trim().slice(0, 30) : "";
    const { answers, attemptId } = body;
    if (attemptId !== undefined && !validOperationId(attemptId))
      return fail("Invalid assignment attempt ID.");
    // The reply to an attempt in time may have been lost. It still has a score.
    if (isClosed(id) && !isSaved(id, attemptId)) return closed();
    if (
      !seenAs(name) ||
      !Array.isArray(answers) ||
      answers.length !== quiz.questions.length ||
      quiz.questions.some((q, i) => !valid(q, answers[i]))
    )
      return fail("Check your name and answers.");
    const score = submit(id, attemptId, gradeAssignment(quiz, name, answers));
    if (score === null)
      return fail(
        "This attempt was already submitted with different details.",
        409,
      );
    return reply({ score });
  }
  return { task, submitAnswers };
}

function assign(db: DatabaseSync, store: Store, id: string) {
  const quiz = store.get(id);
  if (!quiz) return fail("Quiz missing");
  if (quiz.questions.some(isLiveOnly))
    return fail(
      "Anonymous polls, popular votes and Closest wins are live only. Remove them before assigning.",
    );
  const key = randomUUID();
  // Answers are graded by their place, so mix once for everyone.
  const copy = mixOrderings({
    ...quiz,
    questions: quiz.questions.map(withoutMeme),
  });
  addAssignment(db, key, store.encode(copy));
  return reply({ id: key });
}

// Without a moment, the assignment stays open until the host closes it.
function changeLastDate(db: DatabaseSync, { id, body: { until } }: Call) {
  if (until !== null && !isMoment(until))
    return fail("Choose a last date and a time.");
  return setLastDate(db, id, until)
    ? reply({})
    : fail("Assignment closed.", 404);
}

function report(db: DatabaseSync, store: Store, id: string) {
  const row = db.prepare("SELECT body FROM reports WHERE rowid=?").get(id);
  if (!row) return fail("Report unavailable.", 404);
  return large(store.decode<Report>(String(row.body)));
}

function damaged(db: DatabaseSync) {
  const count = (sql: string) => db.prepare(sql).all();
  return [
    ...count("SELECT rowid AS id FROM reports WHERE NOT json_valid(body)").map(
      ({ id }) => `Report ${id} is damaged and cannot be shown.`,
    ),
    ...count("SELECT id FROM tasks WHERE NOT json_valid(body)").map(
      () => "An assignment is damaged and cannot be shown.",
    ),
  ];
}

function library({ db, store, port, now }: ApiOptions, laptop: boolean) {
  const warnings: string[] = [];
  const quizzes = store.list(warnings);
  warnings.push(...damaged(db));
  return large({
    quizzes,
    warnings,
    versions: Object.fromEntries(quizzes.map((q) => [q.id, version(q)])),
    addresses: addresses(),
    port: port(),
    laptop,
    reports: db
      .prepare(
        "SELECT CAST(rowid AS TEXT) AS id, json_extract(body,'$.title') AS title, json_extract(body,'$.date') AS date, json_extract(body,'$.ranks') AS ranks FROM reports WHERE json_valid(body) ORDER BY rowid DESC",
      )
      .all()
      .map((r) => ({ ...r, ranks: JSON.parse(String(r.ranks)) })),
    tasks: listAssignments(db, now()),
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

export function createApi(options: ApiOptions) {
  const { db, store, hosts, secret, port } = options;
  const { pair, redeem } = pairingActions(secret, hosts);
  const { task, submitAnswers } = assignmentActions(options);

  // Maps, because a plain object would also answer to "constructor".
  const anyone = new Map<string, Action>([
    ["bootstrap", ({ laptop }) => reply({ token: laptop ? secret : "" })],
    ["redeem", redeem],
    ["task", task],
    ["submit", submitAnswers],
  ]);
  const hostOnly = new Map<string, Action>([
    ["pair", pair],
    ["network", () => reply({ addresses: addresses(), port: port() })],
    ["report", ({ id }) => report(db, store, id)],
    ["library", ({ laptop }) => library(options, laptop)],
    [
      "save",
      (call) => refusing(() => change(store, validate(call.body.quiz), call)),
    ],
    ["delete", (call) => refusing(() => change(store, undefined, call))],
    ["assign", ({ id }) => assign(db, store, id)],
    [
      "stop",
      ({ id }) => {
        db.prepare("DELETE FROM tasks WHERE id=?").run(id);
        return reply({});
      },
    ],
    ["lastDate", (call) => changeLastDate(db, call)],
    ["generate", generateQuestions],
  ]);

  return async (name: string, call: Call): Promise<Reply> => {
    const open = anyone.get(name);
    if (open) return open(call);
    if (!hosts.has(call.token)) return fail("Pair this device again.", 403);
    const action = hostOnly.get(name);
    return action ? action(call) : fail("Unknown action", 404);
  };
}
