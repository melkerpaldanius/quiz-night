import type { Report } from "./types.ts";

export type LiveReportResult =
  | { status: "committed"; id: string }
  | { status: "not-written" }
  | { status: "uncertain" }
  | { status: "conflict" };

// Commit one snapshot per key. A committed result identifies a persisted
// report and an identical retry returns the same identity. A different
// snapshot under a committed key yields a conflict and leaves it unchanged.
// "not-written" certifies that the key has no committed snapshot and the
// no earlier attempt can still commit. Return "uncertain" if either fact is
// unknown. One live room coordinates a key and shares its in-flight write.
// Implementations treat the snapshot as read-only.
export type LiveReportWriter = (
  report: Report,
  key: string,
) => LiveReportResult | Promise<LiveReportResult>;
