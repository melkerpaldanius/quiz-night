import { isOver } from "./assignment.ts";
import { submissionFingerprint, type GuestAssignments } from "./submissions.ts";

type Row = { body: string | null; version: string | null };
type Connection = {
  query(sql: string, args: readonly unknown[]): Promise<{ rows: Row[] }>;
};
type Database = {
  transaction<T>(work: (tx: Connection) => Promise<T>): Promise<T>;
};

// Prototype fragment only. It is not a complete guest or host adapter.
export function postgresAssignmentSubmit(
  db: Database,
): GuestAssignments["submit"] {
  return (link, attempt, report, now) =>
    db.transaction(async (tx) => {
      const tasks = await tx.query(
        "SELECT owner AS body, until_at::text AS version FROM hosted_assignment_tasks WHERE link=$1 FOR UPDATE",
        [link],
      );
      const task = tasks.rows[0];
      if (!task || !task.body) return "missing";
      const previous =
        attempt === undefined
          ? undefined
          : (
              await tx.query(
                "SELECT fingerprint AS body, score::text AS version FROM hosted_assignment_receipts WHERE link=$1 AND attempt=$2",
                [link, attempt],
              )
            ).rows[0];
      const until = task.version === null ? undefined : Number(task.version);
      if (!previous && isOver(until, now())) return "closed";
      if (!report) return "invalid";
      const fingerprint = submissionFingerprint(report);
      if (previous)
        return previous.body === fingerprint ? Number(previous.version) : null;
      const { name, score } = report.ranks[0];
      if (attempt !== undefined)
        await tx.query(
          "INSERT INTO hosted_assignment_receipts (link,attempt,fingerprint,score) VALUES ($1,$2,$3,$4)",
          [link, attempt, fingerprint, score],
        );
      await tx.query(
        "INSERT INTO hosted_assignment_attempts (link,name,score) VALUES ($1,$2,$3)",
        [link, name, score],
      );
      await tx.query(
        "INSERT INTO hosted_assignment_reports (owner,body) VALUES ($1,$2)",
        [task.body, JSON.stringify(report)],
      );
      return score;
    });
}
