import type { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import type { LiveReportResult } from "./liveReport.ts";
import type { Report } from "./types.ts";
import type { QuizStorage } from "./store.ts";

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

// Owner namespaces are trusted composition input, never inferred from legacy rows.
export function ownerScopedReports(
  db: DatabaseSync,
  codec: Pick<QuizStorage, "encode" | "decode">,
  owner: string,
) {
  if (typeof owner !== "string" || !owner)
    throw Error("Owner namespace is required");
  db.exec(`CREATE TABLE IF NOT EXISTS owner_reports (
    owner TEXT NOT NULL, key TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY (owner, key)
  )`);
  const find = db.prepare(
    "SELECT digest, body FROM owner_reports WHERE owner=? AND key=?",
  );
  function save(report: Report, key: string): LiveReportResult {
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
      const previous = find.get(owner, key);
      missing = !previous;
      if (!previous)
        db.prepare("INSERT INTO owner_reports VALUES (?,?,?,?)").run(
          owner,
          key,
          digest,
          codec.encode(report),
        );
      committing = true;
      db.exec("COMMIT");
      if (previous && previous.digest !== digest) return { status: "conflict" };
      return { status: "committed", id: key };
    } catch {
      const active = began && db.isTransaction;
      if (active) db.exec("ROLLBACK");
      return missing && (!committing || active)
        ? { status: "not-written" }
        : { status: "uncertain" };
    } finally {
      db.exec(`PRAGMA busy_timeout = ${timeout}`);
    }
  }
  async function get(key: string) {
    const row = find.get(owner, key);
    return row ? codec.decode<Report>(String(row.body)) : undefined;
  }
  const list = async () => scopedReportList(db, owner);
  return { save, get, list };
}

function scoredName(value: unknown): value is { name: string; score: number } {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.name === "string" &&
    typeof item.score === "number" &&
    Number.isFinite(item.score)
  );
}

function summary(body: string, id: string) {
  const data: unknown = JSON.parse(body);
  if (!data || typeof data !== "object") throw Error("Invalid report");
  const row = data as Record<string, unknown>;
  if (
    typeof row.title !== "string" ||
    typeof row.date !== "string" ||
    !Number.isFinite(Date.parse(row.date)) ||
    !Array.isArray(row.ranks) ||
    !row.ranks.every(scoredName) ||
    (row.teams !== undefined &&
      (!Array.isArray(row.teams) ||
        !row.teams.every(
          (team: unknown) =>
            scoredName(team) &&
            Array.isArray((team as Record<string, unknown>).members) &&
            ((team as Record<string, unknown>).members as unknown[]).every(
              (member) => typeof member === "string",
            ),
        )))
  )
    throw Error("Invalid report");
  return {
    id,
    title: row.title,
    date: row.date,
    ranks: row.ranks,
    ...(row.teams !== undefined && { teams: row.teams }),
  };
}

function scopedReportList(db: DatabaseSync, owner: string) {
  return storedReportSummaries(
    db
      .prepare(
        "SELECT key AS id, body FROM owner_reports WHERE owner=? ORDER BY rowid DESC",
      )
      .all(owner),
  );
}

export function storedReportSummaries(rows: Iterable<Record<string, unknown>>) {
  const warnings: string[] = [];
  const reports: ReturnType<typeof summary>[] = [];
  for (const { id, body } of rows) {
    try {
      reports.push(summary(String(body), String(id)));
    } catch {
      warnings.push(`Report ${id} is damaged and cannot be shown.`);
    }
  }
  return { reports, warnings };
}
