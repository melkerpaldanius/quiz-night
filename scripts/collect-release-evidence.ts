import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { verifyReleaseEvidence } from "./release-evidence.ts";

const api = "https://api.github.com/repos/melkerpaldanius/quiz-night";
const shaPattern = /^[a-f0-9]{40}$/;
const runFields = [
  "id", "run_attempt", "status", "conclusion",
  "head_sha", "head_branch", "event", "path", "workflow_id",
];
type RecordValue = Record<string, unknown>;
type Run = RecordValue & { id: number; run_attempt: number };
type Get = (path: string) => Promise<RecordValue>;
const record = (value: unknown): value is RecordValue =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function requester(fetcher: typeof fetch, token?: string): Get {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const signal = AbortSignal.timeout(30_000);
  return async path => {
    const response = await fetcher(api + path, { headers, redirect: "error", cache: "no-store", signal });
    if (!response.ok || response.redirected || response.headers.has("link"))
      throw Error("GitHub response unavailable or paginated");
    const body: unknown = await response.json();
    if (!record(body)) throw Error("Invalid GitHub response");
    return body;
  };
}

async function head(get: Get) {
  const ref = await get("/git/ref/heads/main");
  if (ref.ref !== "refs/heads/main" || !record(ref.object) || ref.object.type !== "commit" ||
      typeof ref.object.sha !== "string" || !shaPattern.test(ref.object.sha))
    throw Error("Invalid main ref");
  return ref.object.sha;
}

function collection(body: RecordValue, key: string) {
  const items = body[key];
  if (!Array.isArray(items) || body.total_count !== items.length || items.some(item => !record(item)))
    throw Error("Incomplete GitHub collection");
  return items as RecordValue[];
}

async function listRuns(get: Get, expectedSha: string) {
  const list = await get(`/actions/runs?head_sha=${expectedSha}&event=push&per_page=100`);
  const runs = new Map<number, Run>();
  for (const run of collection(list, "workflow_runs")) {
    if (!positive(run.id) || !positive(run.run_attempt)) throw Error("Invalid run identity");
    if (runs.has(run.id)) throw Error("Duplicate workflow run ID");
    runs.set(run.id, { ...run, id: run.id, run_attempt: run.run_attempt });
  }
  return { runs, totalCount: list.total_count };
}

function sameRuns(before: Map<number, Run>, after: Map<number, Run>) {
  if (before.size !== after.size) return false;
  for (const [id, run] of before) {
    const current = after.get(id);
    if (!current || runFields.some(field => run[field] !== current[field])) return false;
  }
  return true;
}

export async function collectReleaseEvidence(expectedSha: string, fetcher: typeof fetch, token?: string) {
  if (!shaPattern.test(expectedSha)) throw Error("Expected a full lowercase commit SHA");
  const get = requester(fetcher, token);
  const before = await head(get);
  if (before !== expectedSha) throw Error("Main head differs from expected SHA");
  const initial = await listRuns(get, expectedSha);
  const runs: RecordValue[] = [];
  for (const run of initial.runs.values()) {
    const page = await get(`/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
    runs.push({
      ...run, jobs: collection(page, "jobs"),
      jobs_total_count: page.total_count, jobs_attempt: run.run_attempt,
    });
  }
  const latest = await listRuns(get, expectedSha);
  if (!sameRuns(initial.runs, latest.runs)) throw Error("Workflow run metadata changed during collection");
  const after = await head(get);
  if (after !== before) throw Error("Main head changed during collection");
  return verifyReleaseEvidence({
    expectedSha, verifiedHeadSha: after,
    total_count: initial.totalCount, workflow_runs: runs,
  });
}

function isMain(entry: string | undefined) {
  if (!entry) return false;
  if (pathToFileURL(entry).href === import.meta.url) return true;
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    // An importing process may supply an argument that does not name a file.
    return false;
  }
}

if (isMain(process.argv[1])) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !shaPattern.test(args[0])) {
    process.stderr.write("Usage: node scripts/collect-release-evidence.ts EXPECTED_FULL_SHA\n");
    process.exitCode = 2;
  } else {
    collectReleaseEvidence(args[0], fetch, process.env.GITHUB_TOKEN).then(result => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (!result.ok) process.exitCode = 1;
    }).catch(() => {
      process.stderr.write("Unable to collect complete release evidence.\n");
      process.exitCode = 1;
    });
  }
}
