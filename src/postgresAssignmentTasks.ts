import { assignmentTable, isOver, type Attempt } from "./assignment.ts";
import { validate } from "./quiz.ts";
import type { GuestAssignments, HostSessions } from "./submissions.ts";

type Row = { body: string | null; version: string | null };
type Database = {
  query(sql: string, args: readonly unknown[]): Promise<{ rows: Row[] }>;
};

// Prototype: report listing and complete host composition remain separate.
export function postgresAssignmentTasks(db: Database) {
  const assignment: GuestAssignments["assignment"] = async (id, now) => {
    const row = (
      await db.query(
        "SELECT body, until_at::text AS version FROM hosted_assignment_tasks WHERE link=$1",
        [id],
      )
    ).rows[0];
    if (!row?.body) return;
    const until = row.version === null ? undefined : Number(row.version);
    if (now && isOver(until, now())) return "closed";
    return { quiz: validate(JSON.parse(row.body)), until };
  };
  function host(owner: string) {
    if (!owner) throw Error("Owner namespace is required");
    const add: HostSessions["add"] = async (id, quiz) => {
      await db.query(
        "INSERT INTO hosted_assignment_tasks (link,owner,body) VALUES ($1,$2,$3)",
        [id, owner, JSON.stringify(validate(quiz))],
      );
    };
    const setLastDate: HostSessions["setLastDate"] = async (id, until) =>
      (
        await db.query(
          "UPDATE hosted_assignment_tasks SET until_at=$3 WHERE link=$1 AND owner=$2 RETURNING link AS body, NULL AS version",
          [id, owner, until],
        )
      ).rows.length > 0;
    const stop: HostSessions["stop"] = async (id) => {
      await db.query(
        "DELETE FROM hosted_assignment_tasks WHERE link=$1 AND owner=$2",
        [id, owner],
      );
    };
    const tasks = (now: number) => listTasks(db, owner, now);
    return { add, setLastDate, stop, tasks };
  }
  return { host, assignment };
}

async function listTasks(db: Database, owner: string, now: number) {
  const rows = (
    await db.query(
      "SELECT row_to_json(t)::text AS body, NULL AS version FROM (SELECT link, body, until_at FROM hosted_assignment_tasks WHERE owner=$1 ORDER BY ordinal DESC) t",
      [owner],
    )
  ).rows;
  const result = [];
  const warnings: string[] = [];
  for (const row of rows) {
    let item: { link: string; body: string; until_at: number | null };
    let quiz: ReturnType<typeof validate>;
    try {
      item = JSON.parse(String(row.body));
      quiz = validate(JSON.parse(item.body));
    } catch {
      warnings.push("An assignment is damaged and cannot be shown.");
      continue;
    }
    const attempts = (
      await db.query(
        "SELECT row_to_json(a)::text AS body, NULL AS version FROM (SELECT name,score FROM hosted_assignment_attempts WHERE link=$1 ORDER BY ordinal) a",
        [item.link],
      )
    ).rows.map((attempt) => JSON.parse(String(attempt.body)) as Attempt);
    const until = item.until_at === null ? undefined : Number(item.until_at);
    result.push({
      id: item.link,
      title: quiz.title,
      until,
      closed: isOver(until, now),
      older: false,
      table: assignmentTable(attempts),
    });
  }
  return { tasks: result, warnings };
}
