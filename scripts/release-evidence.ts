import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Offline evidence check only. Callers must verify the live main head and fetch
// every run and its jobs at /actions/runs/{id}/attempts/{run_attempt}/jobs.
// A pass does not authorize deployment, migration, or starting a live game.
type JsonRecord = Record<string, unknown>;
const requiredWorkflows = new Map<string, { id: number; jobs: readonly string[] }>([
  [".github/workflows/checks.yml", { id: 467422792, jobs: ["checks", "phones (firefox)", "phones (webkit)"] }],
  [".github/workflows/release-check.yml", { id: 467641949, jobs: ["source-tests", "package", "launch (windows-latest)", "zip-rehearsal", "rehearse"] }],
  [".github/workflows/security-advisory.yml", { id: 470875770, jobs: ["zizmor"] }],
]);
const fullSha = /^[0-9a-f]{40}$/;
const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const positiveInteger = (value: unknown): value is number =>
  Number.isSafeInteger(value) && typeof value === "number" && value > 0;
const fail = (errors: string[], message: string) => errors.push(message);

function verifyWorkflow(
  run: JsonRecord,
  expectedSha: string,
  foundPaths: Set<string>,
  runIds: Set<number>,
  workflowIds: Set<number>,
  jobIds: Set<number>,
  errors: string[],
) {
  const path = typeof run.path === "string" ? run.path.split("@", 1)[0] : "";
  const expectedWorkflow = requiredWorkflows.get(path);
  if (!expectedWorkflow) {
    fail(errors, `unexpected or missing workflow path: ${String(run.path ?? "<missing>")}`);
    return;
  }
  if (foundPaths.has(path)) fail(errors, `duplicate workflow path: ${path}`);
  foundPaths.add(path);
  if (!positiveInteger(run.id) || runIds.has(run.id)) fail(errors, `missing or duplicate run id for ${path}`);
  else runIds.add(run.id);
  if (!positiveInteger(run.workflow_id) || workflowIds.has(run.workflow_id))
    fail(errors, `missing or duplicate workflow id for ${path}`);
  else if (run.workflow_id !== expectedWorkflow.id)
    fail(errors, `${path} has an unexpected workflow id`);
  else workflowIds.add(run.workflow_id);
  if (run.head_sha !== expectedSha) fail(errors, `${path} head SHA does not match expected SHA`);
  if (run.head_branch !== "main") fail(errors, `${path} is not a main branch run`);
  if (run.event !== "push") fail(errors, `${path} is not a push run`);
  if (run.status !== "completed" || run.conclusion !== "success")
    fail(errors, `${path} run did not complete successfully`);
  if (!positiveInteger(run.run_attempt)) fail(errors, `${path} has no valid latest run attempt`);
  if (run.jobs_attempt !== run.run_attempt)
    fail(errors, `${path} jobs were not fetched for the latest run attempt`);
  verifyJobs(run, path, expectedWorkflow.jobs, expectedSha, jobIds, errors);
}

function verifyJobs(
  run: JsonRecord,
  path: string,
  expectedJobs: readonly string[],
  expectedSha: string,
  jobIds: Set<number>,
  errors: string[],
) {
  if (!Array.isArray(run.jobs)) {
    fail(errors, `${path} has no jobs array`);
    return;
  }
  const jobs = run.jobs as unknown[];
  if (run.jobs_total_count !== jobs.length)
    fail(errors, `${path} jobs collection is incomplete or ambiguous`);
  const byName = new Map<string, number>();
  for (const value of jobs) {
    if (!isRecord(value)) {
      fail(errors, `${path} contains an invalid job record`);
      continue;
    }
    if (!positiveInteger(value.id) || jobIds.has(value.id)) fail(errors, `${path} contains a missing or duplicate job id`);
    else jobIds.add(value.id);
    if (value.run_id !== run.id) fail(errors, `${path} contains a job for a different run`);
    if (value.head_sha !== expectedSha) fail(errors, `${path} contains a job for a different head SHA`);
    if (typeof value.name !== "string") {
      fail(errors, `${path} contains a job without a name`);
      continue;
    }
    byName.set(value.name, (byName.get(value.name) ?? 0) + 1);
    if (value.status !== "completed" || value.conclusion !== "success")
      fail(errors, `${path} job ${value.name} did not complete successfully`);
  }
  for (const name of expectedJobs) {
    if (byName.get(name) !== 1) fail(errors, `${path} must contain exactly one successful ${name} job`);
  }
  for (const name of byName.keys()) {
    if (!expectedJobs.includes(name)) fail(errors, `${path} contains unexpected job ${name}`);
  }
}

export function verifyReleaseEvidence(input: unknown = {}) {
  const errors: string[] = [];
  const data = isRecord(input) ? input : {};
  const expectedSha = typeof data.expectedSha === "string" ? data.expectedSha : "";
  const verifiedHeadSha = typeof data.verifiedHeadSha === "string" ? data.verifiedHeadSha : "";
  if (!fullSha.test(expectedSha)) fail(errors, "expectedSha must be a full 40-character lowercase commit SHA");
  if (!fullSha.test(verifiedHeadSha)) fail(errors, "verifiedHeadSha must be a full 40-character lowercase commit SHA");
  if (fullSha.test(expectedSha) && expectedSha !== verifiedHeadSha)
    fail(errors, "expected SHA does not equal the verified main head");
  if (!Array.isArray(data.workflow_runs)) {
    fail(errors, "workflow_runs must be an array");
    return { ok: false, errors };
  }
  const workflowRuns = data.workflow_runs as unknown[];
  if (workflowRuns.length !== requiredWorkflows.size)
    fail(errors, `expected exactly ${requiredWorkflows.size} workflow runs`);
  if (data.total_count !== workflowRuns.length)
    fail(errors, "workflow run collection is incomplete or ambiguous");
  const foundPaths = new Set<string>();
  const runIds = new Set<number>();
  const workflowIds = new Set<number>();
  const jobIds = new Set<number>();
  for (const value of workflowRuns) {
    if (!isRecord(value)) fail(errors, "workflow run record is missing or invalid");
    else verifyWorkflow(value, expectedSha, foundPaths, runIds, workflowIds, jobIds, errors);
  }
  for (const path of requiredWorkflows.keys()) {
    if (!foundPaths.has(path)) fail(errors, `missing workflow ${path}`);
  }
  return { ok: errors.length === 0, errors };
}

function main(argv: string[]) {
  const [file, expectedSha, verifiedHeadSha, ...extra] = argv;
  if (!file || !expectedSha || !verifiedHeadSha || extra.length) {
    process.stderr.write("Usage: node scripts/release-evidence.ts EVIDENCE.json EXPECTED_FULL_SHA VERIFIED_MAIN_HEAD_SHA\n");
    process.exitCode = 2;
    return;
  }
  try {
    const input: unknown = JSON.parse(readFileSync(file, "utf8"));
    const data = isRecord(input) ? input : {};
    const result = verifyReleaseEvidence({
      expectedSha,
      verifiedHeadSha,
      total_count: data.total_count,
      workflow_runs: data.workflow_runs,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Unable to read evidence JSON: ${message}\n`);
    process.exitCode = 2;
  }
}

function isMain(entry: string | undefined): boolean {
  if (!entry) return false;
  if (pathToFileURL(entry).href === import.meta.url) return true;
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    // An importing process may supply an argument that does not name a file.
    return false;
  }
}

if (isMain(process.argv[1])) main(process.argv.slice(2));
