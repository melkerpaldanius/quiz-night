import type { GuestAssignments, HostSessions } from "./submissions.ts";
import type { Report } from "./types.ts";
import { storedReportSummaries } from "./liveReportStorage.ts";
import { postgresAssignmentTasks } from "./postgresAssignmentTasks.ts";
import { postgresAssignmentSubmit } from "./postgresAssignmentSubmit.ts";
import { postgresLiveReports } from "./postgresLiveReports.ts";

type Row = { body: string | null; version: string | null; id?: unknown };
type Connection = {
  query(sql: string, args: readonly unknown[]): Promise<{ rows: Row[] }>;
};
type Database = Connection & {
  transaction<T>(work: (tx: Connection) => Promise<T>): Promise<T>;
};

// Prototype composition; deployment must supply a trusted owner and migration.
export function postgresAssignmentSessions(db: Database): {
  host(owner: string): HostSessions;
  guest: GuestAssignments;
} {
  const tasks = postgresAssignmentTasks(db);
  const guest = {
    assignment: tasks.assignment,
    submit: postgresAssignmentSubmit(db),
  };
  function host(owner: string): HostSessions {
    const assigned = tasks.host(owner);
    const live = postgresLiveReports(db, owner);
    async function report(id: string): Promise<Report | undefined> {
      if (id.startsWith("live:")) return live.report(id);
      const key = /^assignment:([1-9]\d*)$/.exec(id)?.[1];
      if (!key) return;
      const rows = (
        await db.query(
          "SELECT body, NULL AS version FROM hosted_assignment_reports WHERE owner=$1 AND ordinal::text=$2",
          [owner, key],
        )
      ).rows;
      return rows[0]?.body ? (JSON.parse(rows[0].body) as Report) : undefined;
    }
    const library = (now: number) => reportLibrary(db, owner, now);
    return {
      add: assigned.add,
      setLastDate: assigned.setLastDate,
      stop: assigned.stop,
      report,
      library,
    };
  }
  return { host, guest };
}

async function reportLibrary(db: Database, owner: string, now: number) {
  const live = postgresLiveReports(db, owner);
  const assigned = postgresAssignmentTasks(db).host(owner);
  const rows = (
    await db.query(
      "SELECT ordinal::text AS id, body, NULL AS version FROM hosted_assignment_reports WHERE owner=$1 ORDER BY ordinal DESC",
      [owner],
    )
  ).rows;
  const assignment = storedReportSummaries(
    rows.map(({ id, body }) => ({ id, body })),
  );
  const games = await live.library();
  const listing = await assigned.tasks(now);
  const reports = [
    ...assignment.reports.map((item) => ({
      ...item,
      id: "assignment:" + item.id,
    })),
    ...games.reports,
  ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  return {
    reports,
    warnings: [...assignment.warnings, ...games.warnings, ...listing.warnings],
    tasks: listing.tasks,
  };
}
