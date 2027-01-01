import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  assignmentTable,
  isOver,
  type Assignment,
  type Attempt,
} from "./assignment.ts";
import {
  ownerScopedReports,
  storedReportSummaries,
} from "./liveReportStorage.ts";
import type { Quiz, Report } from "./types.ts";
import type { QuizStorage } from "./store.ts";

// What belongs to an assignment and goes with it. Reports outlive it. These are
// tables of their own, because a column more in `tasks` would keep the earlier
// version from adding rows after a rollback.
type Scope = { owner: string };

const schema = (prefix: "" | "scoped_") => `
  CREATE TABLE IF NOT EXISTS ${prefix}submission_receipts (
    task TEXT NOT NULL REFERENCES ${prefix}tasks(id) ON DELETE CASCADE,
    attempt TEXT NOT NULL, fingerprint TEXT NOT NULL, score INTEGER NOT NULL,
    PRIMARY KEY (task, attempt)
  );
  CREATE TABLE IF NOT EXISTS ${prefix}assignment_attempts (
    id INTEGER PRIMARY KEY,
    task TEXT NOT NULL REFERENCES ${prefix}tasks(id) ON DELETE CASCADE,
    name TEXT NOT NULL, score INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ${prefix}assignment_details (
    task TEXT PRIMARY KEY REFERENCES ${prefix}tasks(id) ON DELETE CASCADE,
    until INTEGER, older INTEGER NOT NULL DEFAULT 0
  )`;

export function addAssignment(
  db: DatabaseSync,
  id: string,
  body: string,
  scope?: Scope,
) {
  const prefix = scope ? "scoped_" : "";
  db.exec("SAVEPOINT add_assignment");
  try {
    if (scope)
      db.prepare(
        "INSERT INTO scoped_tasks (id, body, owner) VALUES (?,?,?)",
      ).run(id, body, scope.owner);
    else db.prepare("INSERT INTO tasks VALUES (?,?)").run(id, body);
    db.prepare(`INSERT INTO ${prefix}assignment_details (task) VALUES (?)`).run(
      id,
    );
    db.exec("RELEASE add_assignment");
  } catch (error) {
    db.exec("ROLLBACK TO add_assignment; RELEASE add_assignment");
    throw error;
  }
}

export function lastDate(
  db: DatabaseSync,
  id: string,
  prefix: "" | "scoped_" = "",
) {
  const row = db
    .prepare(`SELECT until FROM ${prefix}assignment_details WHERE task=?`)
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
export function listAssignments(
  db: DatabaseSync,
  now: number,
  scope?: Scope,
): Assignment[] {
  const prefix = scope ? "scoped_" : "";
  const owners = scope ? [scope.owner] : [];
  const filter = scope ? " AND owner=?" : "";
  const attempts = Map.groupBy(
    db
      .prepare(
        `SELECT task,name,score FROM ${prefix}assignment_attempts
        ${scope ? "WHERE task IN (SELECT id FROM scoped_tasks WHERE owner=?)" : ""}
        ORDER BY id`,
      )
      .all(...owners) as (Attempt & { task: string })[],
    ({ task }) => task,
  );
  return db
    .prepare(
      `SELECT id,json_extract(body,'$.title') AS title,until,older FROM ${prefix}tasks LEFT JOIN ${prefix}assignment_details ON task=id WHERE json_valid(body)${filter} ORDER BY ${prefix}tasks.rowid DESC`,
    )
    .all(...owners)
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

export function submissionFingerprint(report: Report) {
  const answers = report.rounds.map((round) => round.results[0].answer);
  return createHash("sha256")
    .update(JSON.stringify([report.ranks[0].name, answers]))
    .digest("hex");
}

function submissionStatements(db: DatabaseSync, prefix: "" | "scoped_") {
  return {
    addReceipt: db.prepare(
      `INSERT INTO ${prefix}submission_receipts (task,attempt,fingerprint,score) VALUES (?,?,?,?)`,
    ),
    addAttempt: db.prepare(
      `INSERT INTO ${prefix}assignment_attempts (task,name,score) VALUES (?,?,?)`,
    ),
  };
}

function initializeAssignments(db: DatabaseSync) {
  db.exec(schema(""));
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
  return writeSubmissions(db, "", save);
}

function writeSubmissions(
  db: DatabaseSync,
  prefix: "" | "scoped_",
  save: (report: Report, task: string) => void,
) {
  const find = db.prepare(
    `SELECT fingerprint,score FROM ${prefix}submission_receipts WHERE task=? AND attempt=?`,
  );
  const { addReceipt, addAttempt } = submissionStatements(db, prefix);
  // Older clients have no attempt ID. Each of their requests is a new attempt.
  const receipt = (task: string, attempt?: string) =>
    attempt === undefined ? undefined : find.get(task, attempt);

  function submit(
    task: string,
    attempt: string | undefined,
    report: Report | undefined,
    now: () => number,
  ) {
    // A failed insert must leave nothing, so that the attempt can be sent again.
    db.exec("BEGIN IMMEDIATE");
    try {
      const exists = db
        .prepare(`SELECT 1 FROM ${prefix}tasks WHERE id=?`)
        .get(task);
      if (!exists) {
        db.exec("COMMIT");
        return "missing" as const;
      }
      const previous = receipt(task, attempt);
      if (!previous && isOver(lastDate(db, task, prefix), now())) {
        db.exec("COMMIT");
        return "closed" as const;
      }
      if (!report) {
        db.exec("COMMIT");
        return "invalid" as const;
      }
      const { name, score } = report.ranks[0];
      const fingerprint = submissionFingerprint(report);
      if (!previous) {
        if (attempt !== undefined)
          addReceipt.run(task, attempt, fingerprint, score);
        addAttempt.run(task, name, score);
        save(report, task);
      }
      db.exec("COMMIT");
      if (!previous) return score;
      return previous.fingerprint === fingerprint
        ? Number(previous.score)
        : null;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
  return submit;
}

// Domain operations hide both the session database and the local snapshot codec.
// A submission is one atomic operation, including the deadline and receipt check.
export interface GuestAssignments {
  // When now is supplied, check the last date before reading the snapshot.
  assignment(
    id: string,
    now?: () => number,
  ): Promise<{ quiz: Quiz; until: number | undefined } | "closed" | undefined>;
  // Read the clock inside the atomic submission, then check the deadline and
  // receipt before persisting the receipt, attempt and report. An undefined
  // report represents invalid answers and never writes. Identical retries
  // return the saved score and changed details return null. Without an attempt
  // ID each valid request counts as a new attempt.
  submit(
    id: string,
    attempt: string | undefined,
    report: Report | undefined,
    now: () => number,
  ): Promise<number | null | "missing" | "closed" | "invalid">;
}

export interface HostSessions {
  add(id: string, quiz: Quiz): Promise<void>;
  setLastDate(id: string, until: number | null): Promise<boolean>;
  stop(id: string): Promise<void>;
  report(id: string): Promise<Report | undefined>;
  library(
    now: number,
  ): Promise<{ warnings: string[]; reports: unknown[]; tasks: Assignment[] }>;
}

export interface SessionStorage extends GuestAssignments, HostSessions {}

export function localSessions(
  db: DatabaseSync,
  codec: Pick<QuizStorage, "encode" | "decode">,
  save: (report: Report) => void,
): SessionStorage {
  const submit = assignmentWriter(db, save);
  return {
    assignment: readAssignment(db, codec, ""),
    async submit(id, attempt, report, now) {
      return submit(id, attempt, report, now);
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

function readAssignment(
  db: DatabaseSync,
  codec: Pick<QuizStorage, "decode">,
  prefix: "" | "scoped_",
): GuestAssignments["assignment"] {
  return async (id, now) => {
    const row = db
      .prepare(
        `SELECT body, until FROM ${prefix}tasks LEFT JOIN ${prefix}assignment_details ON task=id WHERE id=?`,
      )
      .get(id);
    if (!row) return undefined;
    const until = (row.until ?? undefined) as number | undefined;
    if (now && isOver(until, now())) return "closed";
    return { quiz: codec.decode<Quiz>(String(row.body)), until };
  };
}

function sessionLibrary(db: DatabaseSync, now: number) {
  const warnings = [
    ...db
      .prepare(`SELECT rowid AS id FROM reports WHERE NOT json_valid(body)`)
      .all()
      .map(({ id }) => `Report ${id} is damaged and cannot be shown.`),
    ...db
      .prepare(`SELECT id FROM tasks WHERE NOT json_valid(body)`)
      .all()
      .map(() => "An assignment is damaged and cannot be shown."),
  ];
  const reports = db
    .prepare(
      `SELECT CAST(rowid AS TEXT) AS id, json_extract(body,'$.title') AS title, json_extract(body,'$.date') AS date, json_extract(body,'$.ranks') AS ranks, json_extract(body,'$.teams') AS teams FROM reports WHERE json_valid(body) ORDER BY rowid DESC`,
    )
    .all()
    .map(({ teams, ...r }) => ({
      ...r,
      ranks: JSON.parse(String(r.ranks)),
      ...(teams && { teams: JSON.parse(String(teams)) }),
    }));
  return { warnings, reports, tasks: listAssignments(db, now) };
}

// A scoped task ID is the opaque link generated by createApi. Only trusted
// composition supplies an owner. The guest adapter never accepts an owner.
export function scopedSessions(
  db: DatabaseSync,
  codec: Pick<QuizStorage, "encode" | "decode">,
): { host: (owner: string) => HostSessions; guest: GuestAssignments } {
  if (db.prepare("PRAGMA foreign_keys").get()?.foreign_keys !== 1)
    throw Error("Scoped assignments require SQLite foreign keys");
  db.exec(`
    CREATE TABLE IF NOT EXISTS scoped_tasks (
      id TEXT PRIMARY KEY NOT NULL, body TEXT NOT NULL, owner TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS scoped_reports (body TEXT NOT NULL, owner TEXT NOT NULL);
    ${schema("scoped_")}
  `);
  const saveReport = db.prepare(
    "INSERT INTO scoped_reports (body, owner) SELECT ?, owner FROM scoped_tasks WHERE id=?",
  );
  const submit = writeSubmissions(db, "scoped_", (report, task) => {
    if (saveReport.run(codec.encode(report), task).changes !== 1)
      throw Error("Scoped submission report was not written");
  });
  const guest: GuestAssignments = {
    assignment: readAssignment(db, codec, "scoped_"),
    async submit(...args) {
      return submit(...args);
    },
  };
  return { host: (owner) => scopedHostSessions(db, codec, owner), guest };
}

const assignmentReportPrefix = "assignment:";
const liveReportPrefix = "live:";

function scopedHostReports(
  db: DatabaseSync,
  codec: Pick<QuizStorage, "encode" | "decode">,
  owner: string,
) {
  const live = ownerScopedReports(db, codec, owner);
  return {
    async report(id: string) {
      if (id.startsWith(liveReportPrefix))
        return live.get(id.slice(liveReportPrefix.length));
      if (!id.startsWith(assignmentReportPrefix)) return;
      const row = db
        .prepare("SELECT body FROM scoped_reports WHERE rowid=? AND owner=?")
        .get(id.slice(assignmentReportPrefix.length), owner);
      return row ? codec.decode<Report>(String(row.body)) : undefined;
    },
    async library(now: number) {
      const assignment = storedReportSummaries(
        db
          .prepare(
            "SELECT CAST(rowid AS TEXT) AS id, body FROM scoped_reports WHERE owner=? ORDER BY rowid DESC",
          )
          .all(owner),
      );
      const games = await live.list();
      // Stable sort keeps the per-source order on ties, with assignments first.
      const reports = [
        ...assignment.reports.map((row) => ({
          ...row,
          id: assignmentReportPrefix + row.id,
        })),
        ...games.reports.map((row) => ({
          ...row,
          id: liveReportPrefix + row.id,
        })),
      ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      const warnings = [
        ...assignment.warnings,
        ...games.warnings,
        ...db
          .prepare(
            "SELECT id FROM scoped_tasks WHERE owner=? AND NOT json_valid(body)",
          )
          .all(owner)
          .map(() => "An assignment is damaged and cannot be shown."),
      ];
      return { reports, warnings, tasks: listAssignments(db, now, { owner }) };
    },
  } satisfies Pick<HostSessions, "report" | "library">;
}

function scopedHostSessions(
  db: DatabaseSync,
  codec: Pick<QuizStorage, "encode" | "decode">,
  owner: string,
): HostSessions {
  if (typeof owner !== "string" || !owner)
    throw Error("Owner namespace is required");
  const scope = { owner };
  return {
    async add(id, quiz) {
      addAssignment(db, id, codec.encode(quiz), scope);
    },
    async setLastDate(id, until) {
      return (
        db
          .prepare(
            `UPDATE scoped_assignment_details SET until=?
        WHERE task=(SELECT id FROM scoped_tasks WHERE id=? AND owner=?)`,
          )
          .run(until, id, owner).changes > 0
      );
    },
    async stop(id) {
      db.prepare("DELETE FROM scoped_tasks WHERE id=? AND owner=?").run(
        id,
        owner,
      );
    },
    ...scopedHostReports(db, codec, owner),
  };
}
