import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  assignmentTable,
  isOver,
  type Assignment,
  type Attempt,
} from "./assignment.ts";
import type { Quiz, Report } from "./types.ts";
import type { QuizStorage } from "./store.ts";

// What belongs to an assignment and goes with it. Reports outlive it. These are
// tables of their own, because a column more in `tasks` would keep the earlier
// version from adding rows after a rollback.
const schema = `
  CREATE TABLE IF NOT EXISTS submission_receipts (
    task TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    attempt TEXT NOT NULL, fingerprint TEXT NOT NULL, score INTEGER NOT NULL,
    PRIMARY KEY (task, attempt)
  );
  CREATE TABLE IF NOT EXISTS assignment_attempts (
    id INTEGER PRIMARY KEY,
    task TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    name TEXT NOT NULL, score INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS assignment_details (
    task TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    until INTEGER, older INTEGER NOT NULL DEFAULT 0
  )`;

export function addAssignment(db: DatabaseSync, id: string, body: string) {
  db.prepare("INSERT INTO tasks VALUES (?,?)").run(id, body);
  db.prepare("INSERT INTO assignment_details (task) VALUES (?)").run(id);
}

export function lastDate(db: DatabaseSync, id: string) {
  const row = db
    .prepare("SELECT until FROM assignment_details WHERE task=?")
    .get(id);
  return (row?.until ?? undefined) as number | undefined;
}

export const setLastDate = (
  db: DatabaseSync,
  id: string,
  until: number | null,
) =>
  db
    .prepare("UPDATE assignment_details SET until=? WHERE task=?")
    .run(until, id).changes > 0;

// For hosts only, because it names everyone who answered. Newest first.
export function listAssignments(db: DatabaseSync, now: number): Assignment[] {
  const attempts = Map.groupBy(
    db
      .prepare("SELECT task,name,score FROM assignment_attempts ORDER BY id")
      .all() as (Attempt & { task: string })[],
    ({ task }) => task,
  );
  return db
    .prepare(
      "SELECT id,json_extract(body,'$.title') AS title,until,older FROM tasks LEFT JOIN assignment_details ON task=id WHERE json_valid(body) ORDER BY tasks.rowid DESC",
    )
    .all()
    .map((row) => {
      const until = (row.until ?? undefined) as number | undefined;
      return {
        id: String(row.id),
        title: String(row.title),
        until,
        closed: isOver(until, now),
        older: Boolean(row.older),
        table: assignmentTable(attempts.get(String(row.id)) ?? []),
      };
    });
}

function submissionFingerprint(report: Report) {
  const answers = report.rounds.map((round) => round.results[0].answer);
  return createHash("sha256")
    .update(JSON.stringify([report.ranks[0].name, answers]))
    .digest("hex");
}

function submissionStatements(db: DatabaseSync) {
  return {
    addReceipt: db.prepare(
      "INSERT INTO submission_receipts (task,attempt,fingerprint,score) VALUES (?,?,?,?)",
    ),
    addAttempt: db.prepare(
      "INSERT INTO assignment_attempts (task,name,score) VALUES (?,?,?)",
    ),
  };
}

function initializeAssignments(db: DatabaseSync) {
  db.exec(schema);
  // Nothing tells which reports belong to an assignment of an earlier version.
  db.exec(
    "INSERT OR IGNORE INTO assignment_details (task,older) SELECT id,1 FROM tasks",
  );
}

export function assignmentWriter(
  db: DatabaseSync,
  save: (report: Report) => void,
) {
  initializeAssignments(db);
  const find = db.prepare(
    "SELECT fingerprint,score FROM submission_receipts WHERE task=? AND attempt=?",
  );
  const { addReceipt, addAttempt } = submissionStatements(db);
  // Older clients have no attempt ID. Each of their requests is a new attempt.
  const receipt = (task: string, attempt?: string) =>
    attempt === undefined ? undefined : find.get(task, attempt);

  function submit(
    task: string,
    attempt: string | undefined,
    report: Report,
    now: number,
  ) {
    const { name, score } = report.ranks[0];
    const fingerprint = submissionFingerprint(report);
    // A failed insert must leave nothing, so that the attempt can be sent again.
    db.exec("BEGIN IMMEDIATE");
    try {
      const exists = db.prepare("SELECT 1 FROM tasks WHERE id=?").get(task);
      if (!exists) {
        db.exec("COMMIT");
        return "missing" as const;
      }
      const previous = receipt(task, attempt);
      if (isOver(lastDate(db, task), now) && !previous) {
        db.exec("COMMIT");
        return "closed" as const;
      }
      if (!previous) {
        if (attempt !== undefined)
          addReceipt.run(task, attempt, fingerprint, score);
        addAttempt.run(task, name, score);
        save(report);
      }
      db.exec("COMMIT");
      if (!previous) return score;
      return previous.fingerprint === fingerprint
        ? Number(previous.score)
        : null;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return {
    submit,
    isSaved: (task: string, attempt?: string) =>
      receipt(task, attempt) !== undefined,
  };
}

// Domain operations hide both the session database and the local snapshot codec.
// A submission is one atomic operation, including the deadline and receipt check.
export interface SessionStorage {
  // When now is supplied, check the last date before reading the snapshot.
  assignment(
    id: string,
    now?: number,
  ): Promise<{ quiz: Quiz; until: number | undefined } | "closed" | undefined>;
  // Used to allow a saved attempt through validation after its deadline.
  isSaved(id: string, attempt?: string): Promise<boolean>;
  // Atomically recheck existence and deadline, compare any receipt, and save
  // the receipt, attempt and report. Identical retries return the saved score;
  // a different name or answers for that attempt returns null. A missing ID
  // means each request is a new attempt.
  submit(
    id: string,
    attempt: string | undefined,
    report: Report,
    now: number,
  ): Promise<number | null | "missing" | "closed">;
  add(id: string, quiz: Quiz): Promise<void>;
  setLastDate(id: string, until: number | null): Promise<boolean>;
  stop(id: string): Promise<void>;
  report(id: string): Promise<Report | undefined>;
  library(
    now: number,
  ): Promise<{ warnings: string[]; reports: unknown[]; tasks: Assignment[] }>;
}

export function localSessions(
  db: DatabaseSync,
  codec: Pick<QuizStorage, "encode" | "decode">,
  save: (report: Report) => void,
): SessionStorage {
  const writer = assignmentWriter(db, save);
  return {
    async assignment(id, now) {
      const until = lastDate(db, id);
      if (now !== undefined && isOver(until, now)) return "closed";
      const row = db.prepare("SELECT body FROM tasks WHERE id=?").get(id);
      return row
        ? {
            quiz: codec.decode<Quiz>(String(row.body)),
            until,
          }
        : undefined;
    },
    async isSaved(id, attempt) {
      return writer.isSaved(id, attempt);
    },
    async submit(id, attempt, report, now) {
      return writer.submit(id, attempt, report, now);
    },
    async add(id, quiz) {
      addAssignment(db, id, codec.encode(quiz));
    },
    async setLastDate(id, until) {
      return setLastDate(db, id, until);
    },
    async stop(id) {
      db.prepare("DELETE FROM tasks WHERE id=?").run(id);
    },
    async report(id) {
      const row = db.prepare("SELECT body FROM reports WHERE rowid=?").get(id);
      return row ? codec.decode<Report>(String(row.body)) : undefined;
    },
    async library(now) {
      return sessionLibrary(db, now);
    },
  };
}

function sessionLibrary(db: DatabaseSync, now: number) {
  const warnings = [
    ...db
      .prepare("SELECT rowid AS id FROM reports WHERE NOT json_valid(body)")
      .all()
      .map(({ id }) => `Report ${id} is damaged and cannot be shown.`),
    ...db
      .prepare("SELECT id FROM tasks WHERE NOT json_valid(body)")
      .all()
      .map(() => "An assignment is damaged and cannot be shown."),
  ];
  const reports = db
    .prepare(
      "SELECT CAST(rowid AS TEXT) AS id, json_extract(body,'$.title') AS title, json_extract(body,'$.date') AS date, json_extract(body,'$.ranks') AS ranks, json_extract(body,'$.teams') AS teams FROM reports WHERE json_valid(body) ORDER BY rowid DESC",
    )
    .all()
    .map(({ teams, ...r }) => ({
      ...r,
      ranks: JSON.parse(String(r.ranks)),
      ...(teams && { teams: JSON.parse(String(teams)) }),
    }));
  return { warnings, reports, tasks: listAssignments(db, now) };
}
