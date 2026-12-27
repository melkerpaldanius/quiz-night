import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withoutAnswer } from "./answers.ts";
import { isMoment, isOver } from "./assignment.ts";
import { asked, onlyCards } from "./cards.ts";
import { isLocalHost, type LocalIdentity } from "./identity.ts";
import { eachOnce } from "./words.ts";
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

type ApiOptions = {
  db: DatabaseSync;
  store: Store;
  save: (report: Report) => void;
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

function save(store: Store, quiz: Quiz, { body, id }: Call): Reply {
  const { creationId } = body;
  if (
    creationId !== undefined &&
    (!validOperationId(creationId) || quiz.id || body.version !== undefined)
  )
    return fail("Invalid quiz creation ID");
  const key = creationId ?? (quiz.id || id || randomUUID());
  if (!validKey(key)) return fail("Invalid quiz identifier");
  const current = version(store.get(key));
  const saved = { ...quiz, id: key };
  const done = () =>
    reply({ id: key, version: version(saved), stamp: store.stamp(key) });
  // The reply to the same request may have been lost. What it asked for is
  // already so, and only something else is a conflict.
  if (current === version(saved)) return done();
  if (current !== body.version) return changedElsewhere();
  store.save(saved);
  return done();
}

// The list knows a quiz by its stamp. A page that was open while Quiz Night was
// updated from 1.1 sends a version instead.
function remove(store: Store, { body, id }: Call): Reply {
  if (!validKey(id)) return fail("Invalid quiz identifier");
  const stamp = store.stamp(id);
  const known =
    body.stamp === undefined
      ? body.version === version(store.get(id))
      : body.stamp === stamp;
  // A quiz that is already gone is what a repeated request asked for.
  if (stamp && !known) return changedElsewhere();
  store.delete(id);
  return reply({ id });
}

// One quiz with its photos, and the version that a save has to name.
function open(store: Store, id: string): Reply {
  const quiz = store.get(id);
  return quiz
    ? large({ quiz, version: version(quiz) })
    : fail("Quiz missing. Refresh the library.", 404);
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
      "Anonymous polls, open answers without names, popular votes and Closest wins are live only. Remove them before assigning.",
    );
  // Title cards are for a room that plays together.
  const questions = asked(quiz.questions).map(withoutMeme);
  if (!questions.length) return fail(onlyCards);
  const key = randomUUID();
  // Answers are graded by their place, so mix once for everyone.
  // The cover is for the library and the lobby.
  const copy = mixOrderings({ ...quiz, questions, image: undefined });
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

// Pages already open during an update still expect full quizzes and versions.
function libraryQuizzes(store: Store, warnings: string[], summaries: boolean) {
  if (summaries) return { quizzes: store.list(warnings) };
  const quizzes = store.legacyList(warnings);
  return {
    quizzes,
    versions: Object.fromEntries(
      quizzes.map((quiz) => [quiz.id, version(quiz)]),
    ),
  };
}

function library({ db, store, port, now }: ApiOptions, { body, laptop }: Call) {
  const warnings: string[] = [];
  const shelf = libraryQuizzes(store, warnings, body.summaries === true);
  warnings.push(...damaged(db));
  return large({
    ...shelf,
    warnings,
    addresses: addresses(),
    port: port(),
    laptop,
    reports: db
      .prepare(
        "SELECT CAST(rowid AS TEXT) AS id, json_extract(body,'$.title') AS title, json_extract(body,'$.date') AS date, json_extract(body,'$.ranks') AS ranks, json_extract(body,'$.teams') AS teams FROM reports WHERE json_valid(body) ORDER BY rowid DESC",
      )
      .all()
      .map(({ teams, ...r }) => ({
        ...r,
        ranks: JSON.parse(String(r.ranks)),
        ...(teams && { teams: JSON.parse(String(teams)) }),
      })),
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
  const { db, store, hosts, identity, secret, port } = options;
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
    ["library", (call) => library(options, call)],
    ["quiz", ({ id }) => open(store, id)],
    ["cover", ({ id }) => large({ image: store.cover(id) })],
    [
      "save",
      (call) => refusing(() => save(store, validate(call.body.quiz), call)),
    ],
    ["delete", (call) => refusing(() => remove(store, call))],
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
    if (!isLocalHost(identity.identify(call.token)))
      return fail("Pair this device again.", 403);
    const action = hostOnly.get(name);
    return action ? action(call) : fail("Unknown action", 404);
  };
}
