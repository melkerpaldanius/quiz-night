import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Report } from "./types.ts";

// Keep retry receipts only while the assignment is open. Reports outlive it.
export function assignmentWriter(
  db: DatabaseSync,
  save: (report: Report) => void,
) {
  db.exec(`CREATE TABLE IF NOT EXISTS submission_receipts (
    task TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    attempt TEXT NOT NULL, fingerprint TEXT NOT NULL, score INTEGER NOT NULL,
    PRIMARY KEY (task, attempt)
  )`);
  const insert =
    db.prepare(`INSERT INTO submission_receipts (task,attempt,fingerprint,score)
    VALUES (?,?,?,?) ON CONFLICT(task,attempt) DO NOTHING`);
  const find = db.prepare(
    "SELECT fingerprint,score FROM submission_receipts WHERE task=? AND attempt=?",
  );

  return (task: string, attempt: string | undefined, report: Report) => {
    const { name, score } = report.ranks[0];
    // Older clients have no attempt ID. Never merge by player name.
    if (attempt === undefined) {
      save(report);
      return score;
    }
    const answers = report.rounds.map((round) => round.results[0].answer);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([name, answers]))
      .digest("hex");
    // A failed report insert must leave the attempt available for retry.
    db.exec("BEGIN IMMEDIATE");
    try {
      if (insert.run(task, attempt, fingerprint, score).changes) {
        save(report);
        db.exec("COMMIT");
        return score;
      }
      const previous = find.get(task, attempt)!;
      db.exec("COMMIT");
      return previous.fingerprint === fingerprint
        ? Number(previous.score)
        : null;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
}
