import { storedReportSummaries } from "./liveReportStorage.ts";
import type { LiveReportWriter } from "./liveReport.ts";
import type { Report } from "./types.ts";

type Database = {
  query(
    sql: string,
    args: readonly unknown[],
  ): Promise<{ rows: { body: unknown; id?: unknown }[] }>;
};

// The owner is supplied by verified composition, never by the request body.
export function postgresLiveReports(db: Database, owner: string) {
  if (typeof owner !== "string" || !owner) throw Error("Owner is required.");
  const save: LiveReportWriter = async (report, key) => {
    const body = JSON.stringify(report);
    try {
      const result = await db.query(
        "INSERT INTO hosted_live_reports (owner, key, body) VALUES ($1, $2, $3) ON CONFLICT (owner, key) DO UPDATE SET body = hosted_live_reports.body RETURNING body",
        [owner, key, body],
      );
      if (result.rows.length !== 1) return { status: "uncertain" };
      return result.rows[0].body === body
        ? { status: "committed", id: key }
        : { status: "conflict" };
    } catch {
      // A failed acknowledgement cannot prove whether the write committed.
      return { status: "uncertain" };
    }
  };
  async function report(id: string): Promise<Report | undefined> {
    if (!id.startsWith("live:")) return;
    const { rows } = await db.query(
      "SELECT body FROM hosted_live_reports WHERE owner = $1 AND key = $2",
      [owner, id.slice(5)],
    );
    return rows[0] ? (JSON.parse(String(rows[0].body)) as Report) : undefined;
  }
  async function library() {
    const { rows } = await db.query(
      "SELECT key AS id, body FROM hosted_live_reports WHERE owner = $1 ORDER BY ordinal DESC",
      [owner],
    );
    const result = storedReportSummaries(
      rows.map(({ id, body }) => ({ id, body })),
    );
    return {
      warnings: result.warnings,
      reports: result.reports.map((item) => ({
        ...item,
        id: "live:" + item.id,
      })),
      tasks: [],
    };
  }
  return { save, report, library };
}
