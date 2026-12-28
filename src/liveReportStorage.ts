import type { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import type { LiveReportResult } from "./liveReport.ts";
import type { Report } from "./types.ts";

export function localReportWriter(
  db: DatabaseSync,
  codec: { encode(report: Report): string },
) {
  return (report: Report, key: string): LiveReportResult => {
    const digest = createHash("sha256")
      .update(JSON.stringify(report))
      .digest("hex");
    const timeout = Number(db.prepare("PRAGMA busy_timeout").get()?.timeout);
    db.exec("PRAGMA busy_timeout = 1000");
    let began = false;
    let missing = false;
    let committing = false;
    try {
      db.exec("BEGIN IMMEDIATE");
      began = true;
      const hasReceipts = db
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE name='live_report_receipts'",
        )
        .get();
      const existing =
        hasReceipts &&
        db
          .prepare("SELECT digest FROM live_report_receipts WHERE key=?")
          .get(key);
      missing = !existing;
      if (missing) {
        // Open older libraries without needing space for a schema change at startup.
        if (!hasReceipts)
          db.exec(
            "CREATE TABLE live_report_receipts (key TEXT PRIMARY KEY, digest TEXT NOT NULL)",
          );
        db.prepare("INSERT INTO live_report_receipts VALUES (?,?)").run(
          key,
          digest,
        );
        db.prepare("INSERT INTO reports(body) VALUES (?)").run(
          codec.encode(report),
        );
      }
      committing = true;
      db.exec("COMMIT");
      if (existing && existing.digest !== digest) return { status: "conflict" };
      return { status: "committed", id: key };
    } catch {
      const active = began && db.isTransaction;
      if (active) db.exec("ROLLBACK");
      // A failed statement can itself roll back the transaction (e.g. FULL).
      // A failed COMMIT without an active transaction gives no such proof.
      return missing && (!committing || active)
        ? { status: "not-written" }
        : { status: "uncertain" };
    } finally {
      db.exec(`PRAGMA busy_timeout = ${timeout}`);
    }
  };
}
