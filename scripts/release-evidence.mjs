import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Offline evidence check only. Callers must verify the live main head and fetch
// every run and its jobs at /actions/runs/{id}/attempts/{run_attempt}/jobs.
// A pass does not authorize deployment, migration, or starting a live game.
const requiredWorkflows = new Map([
  [".github/workflows/checks.yml", { id: 467422792, jobs: ["checks", "phones (firefox)", "phones (webkit)"] }],
  [".github/workflows/release-check.yml", { id: 467641949, jobs: ["source-tests", "package", "launch (windows-latest)", "zip-rehearsal", "rehearse"] }],
  [".github/workflows/security-advisory.yml", { id: 470875770, jobs: ["zizmor"] }],
]);
const fullSha = /^[0-9a-f]{40}$/;
const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const fail = (errors, message) => errors.push(message);

function verifyWorkflow(run, expectedSha, foundPaths, runIds, workflowIds, jobIds, errors) {
  const path = typeof run.path === "string" ? run.path.split("@", 1)[0] : "";
  const expectedWorkflow = requiredWorkflows.get(path);
  if (!expectedWorkflow) {
    fail(errors, `unexpected or missing workflow path: ${run.path ?? "<missing>"}`);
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
  verifyJobs(run, expectedWorkflow.jobs, expectedSha, jobIds, errors);
}

function verifyJobs(run, expectedJobs, expectedSha, jobIds, errors) {
  const path = run.path.split("@", 1)[0];
  if (!Array.isArray(run.jobs)) {
    fail(errors, `${path} has no jobs array`);
    return;
  }
  if (run.jobs_total_count !== run.jobs.length)
    fail(errors, `${path} jobs collection is incomplete or ambiguous`);
  const byName = new Map();
  for (const job of run.jobs) {
    if (!job || typeof job !== "object") {
      fail(errors, `${path} contains an invalid job record`);
      continue;
    }
    if (!positiveInteger(job.id) || jobIds.has(job.id)) fail(errors, `${path} contains a missing or duplicate job id`);
    else jobIds.add(job.id);
    if (job.run_id !== run.id) fail(errors, `${path} contains a job for a different run`);
    if (job.head_sha !== expectedSha) fail(errors, `${path} contains a job for a different head SHA`);
    if (typeof job.name !== "string") {
      fail(errors, `${path} contains a job without a name`);
      continue;
    }
    byName.set(job.name, (byName.get(job.name) ?? 0) + 1);
    if (job.status !== "completed" || job.conclusion !== "success")
      fail(errors, `${path} job ${job.name} did not complete successfully`);
  }
  for (const name of expectedJobs) {
    if (byName.get(name) !== 1) fail(errors, `${path} must contain exactly one successful ${name} job`);
  }
  for (const name of byName.keys()) {
    if (!expectedJobs.includes(name)) fail(errors, `${path} contains unexpected job ${name}`);
  }
}

export function verifyReleaseEvidence({ expectedSha, verifiedHeadSha, total_count, workflow_runs } = {}) {
  const errors = [];
  if (!fullSha.test(expectedSha ?? "")) fail(errors, "expectedSha must be a full 40-character lowercase commit SHA");
  if (!fullSha.test(verifiedHeadSha ?? "")) fail(errors, "verifiedHeadSha must be a full 40-character lowercase commit SHA");
  if (fullSha.test(expectedSha ?? "") && expectedSha !== verifiedHeadSha)
    fail(errors, "expected SHA does not equal the verified main head");
  if (!Array.isArray(workflow_runs)) {
    fail(errors, "workflow_runs must be an array");
    return { ok: false, errors };
  }
  if (workflow_runs.length !== requiredWorkflows.size)
    fail(errors, `expected exactly ${requiredWorkflows.size} workflow runs`);
  if (total_count !== workflow_runs.length)
    fail(errors, "workflow run collection is incomplete or ambiguous");
  const foundPaths = new Set();
  const runIds = new Set();
  const workflowIds = new Set();
  const jobIds = new Set();
  for (const run of workflow_runs) {
    if (!run || typeof run !== "object") fail(errors, "workflow run record is missing or invalid");
    else verifyWorkflow(run, expectedSha, foundPaths, runIds, workflowIds, jobIds, errors);
  }
  for (const path of requiredWorkflows.keys()) {
    if (!foundPaths.has(path)) fail(errors, `missing workflow ${path}`);
  }
  return { ok: errors.length === 0, errors };
}

function main(argv) {
  const [file, expectedSha, verifiedHeadSha, ...extra] = argv;
  if (!file || !expectedSha || !verifiedHeadSha || extra.length) {
    process.stderr.write("Usage: node scripts/release-evidence.mjs EVIDENCE.json EXPECTED_FULL_SHA VERIFIED_MAIN_HEAD_SHA\n");
    process.exitCode = 2;
    return;
  }
  try {
    const input = JSON.parse(readFileSync(file, "utf8"));
    const result = verifyReleaseEvidence({ expectedSha, verifiedHeadSha, total_count: input.total_count, workflow_runs: input.workflow_runs });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`Unable to read evidence JSON: ${error.message}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main(process.argv.slice(2));
