import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  assignmentTable,
  isOver,
  type Assignment,
  type Attempt,
} from "./assignment.ts";
import type { Report } from "./types.ts";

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

export function assignmentWriter(
  db: DatabaseSync,
  save: (report: Report) => void,
) {
  db.exec(schema);
  // Nothing tells which reports belong to an assignment of an earlier version.
  db.exec(
    "INSERT OR IGNORE INTO assignment_details (task,older) SELECT id,1 FROM tasks",
  );
  const find = db.prepare(
    "SELECT fingerprint,score FROM submission_receipts WHERE task=? AND attempt=?",
  );
  const addReceipt = db.prepare(
    "INSERT INTO submission_receipts (task,attempt,fingerprint,score) VALUES (?,?,?,?)",
  );
  const addAttempt = db.prepare(
    "INSERT INTO assignment_attempts (task,name,score) VALUES (?,?,?)",
  );
  // Older clients have no attempt ID. Each of their requests is a new attempt.
  const receipt = (task: string, attempt?: string) =>
    attempt === undefined ? undefined : find.get(task, attempt);

  function submit(task: string, attempt: string | undefined, report: Report) {
    const { name, score } = report.ranks[0];
    const answers = report.rounds.map((round) => round.results[0].answer);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([name, answers]))
      .digest("hex");
    // A failed insert must leave nothing, so that the attempt can be sent again.
    db.exec("BEGIN IMMEDIATE");
    try {
      const previous = receipt(task, attempt);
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
