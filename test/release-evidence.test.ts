import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { verifyReleaseEvidence } from "../scripts/release-evidence.ts";

const sha = "d93ddfdb1272879cb1d2ed150d85ec08382b93af";
type Job = {
  id: number;
  run_id: number;
  name: string;
  head_sha: string;
  status: string;
  conclusion: string;
};
type Run = {
  id: number;
  workflow_id: number;
  path: string;
  head_sha: string;
  head_branch: string;
  event: string;
  run_attempt: number;
  jobs_attempt: number;
  status: string;
  conclusion: string;
  jobs_total_count: number;
  jobs: Job[];
};
type Evidence = { total_count: number; workflow_runs: Run[] };
type Input = Evidence & { expectedSha: string; verifiedHeadSha: string };
type Mutation = (input: Input) => void;
type Workflow = readonly [path: string, id: number, jobs: readonly string[]];

const workflows: readonly Workflow[] = [
  [".github/workflows/checks.yml", 467422792, ["checks", "phones (firefox)", "phones (webkit)"]],
  [".github/workflows/release-check.yml", 467641949, ["source-tests", "package", "launch (windows-latest)", "zip-rehearsal", "rehearse"]],
  [".github/workflows/security-advisory.yml", 470875770, ["zizmor"]],
];

function evidence(): Evidence {
  const workflow_runs = [];
  for (const [path, workflow_id, names] of workflows) {
    const id = workflow_id + 1000;
    workflow_runs.push({
      id,
      workflow_id,
      path: `${path}@refs/heads/main`,
      head_sha: sha,
      head_branch: "main",
      event: "push",
      run_attempt: 1,
      jobs_attempt: 1,
      status: "completed",
      conclusion: "success",
      jobs_total_count: names.length,
      jobs: names.map((name, index) => ({
        id: id * 10 + index,
        run_id: id,
        name,
        head_sha: sha,
        status: "completed",
        conclusion: "success",
      })),
    });
  }
  return { total_count: workflow_runs.length, workflow_runs };
}

test("accepts exact successful main push evidence for the pinned full SHA", () => {
  const result = verifyReleaseEvidence({ expectedSha: sha, verifiedHeadSha: sha, ...evidence() });
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
});

test("fails closed when evidence is missing, stale, failed, skipped, neutral, cancelled, or ambiguous", () => {
  const cases: Mutation[] = [
    (input) => input.workflow_runs.pop(),
    (input) => { input.total_count += 1; },
    (input) => { input.workflow_runs[0].jobs_total_count += 1; },
    (input) => { input.workflow_runs[0].head_sha = "a".repeat(40); },
    (input) => { input.workflow_runs[0].conclusion = "failure"; },
    (input) => { input.workflow_runs[0].conclusion = "neutral"; },
    (input) => { input.workflow_runs[0].conclusion = "skipped"; },
    (input) => { input.workflow_runs[0].jobs[0].conclusion = "cancelled"; },
    (input) => { input.workflow_runs[0].jobs[0].conclusion = "skipped"; },
    (input) => { input.workflow_runs[0].jobs[0].conclusion = "neutral"; },
    (input) => { input.workflow_runs[0].conclusion = "cancelled"; },
    (input) => { input.workflow_runs.push({ ...input.workflow_runs[0] }); },
    (input) => {
      const run = input.workflow_runs[0];
      run.jobs.pop();
      run.jobs_total_count = run.jobs.length;
    },
    (input) => {
      const run = input.workflow_runs[0];
      run.jobs.push({ ...run.jobs[0], id: 8 });
      run.jobs_total_count = run.jobs.length;
    },
  ];
  for (const alter of cases) {
    const input: Input = { expectedSha: sha, verifiedHeadSha: sha, ...evidence() };
    alter(input);
    assert.equal(verifyReleaseEvidence(input).ok, false);
  }
});

test("requires exact immutable SHA, main push identity, latest attempt, and exact jobs", () => {
  const alterations: Mutation[] = [
    (input) => { input.expectedSha = sha.slice(0, -1); },
    (input) => { input.verifiedHeadSha = "b".repeat(40); },
    (input) => { input.workflow_runs[0].event = "workflow_dispatch"; },
    (input) => { input.workflow_runs[0].workflow_id = 123456789; },
    (input) => { input.workflow_runs[0].head_branch = "feature"; },
    (input) => { input.workflow_runs[0].run_attempt = 0; },
    (input) => { input.workflow_runs[0].run_attempt = 2; },
    (input) => { input.workflow_runs[0].status = "in_progress"; },
    (input) => { input.workflow_runs[0].jobs[0].run_id += 1; },
    (input) => { input.workflow_runs[0].jobs[0].head_sha = "c".repeat(40); },
    (input) => { input.workflow_runs[0].jobs[0].status = "queued"; },
    (input) => {
      const run = input.workflow_runs[0];
      run.jobs.push({ ...run.jobs[0], id: 8, name: "unexpected" });
      run.jobs_total_count = run.jobs.length;
    },
    (input) => { input.workflow_runs[1].jobs[0].id = input.workflow_runs[0].jobs[0].id; },
  ];
  for (const alter of alterations) {
    const input = { expectedSha: sha, verifiedHeadSha: sha, ...evidence() };
    alter(input);
    assert.equal(verifyReleaseEvidence(input).ok, false);
  }
});

test("CLI treats the operator SHA arguments as authoritative, not evidence JSON", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-release-evidence-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "evidence.json");
  const script = fileURLToPath(new URL("../scripts/release-evidence.ts", import.meta.url));
  const otherSha = "b".repeat(40);
  writeFileSync(file, JSON.stringify({ ...evidence(), expectedSha: sha, verifiedHeadSha: sha }));
  const mismatch = spawnSync(process.execPath, [script, file, sha, otherSha], { encoding: "utf8" });
  assert.equal(mismatch.status, 1, mismatch.stderr || mismatch.stdout);
  assert.match(mismatch.stdout, /expected SHA does not equal the verified main head/);
  const stale = spawnSync(process.execPath, [script, file, otherSha, otherSha], { encoding: "utf8" });
  assert.equal(stale.status, 1, stale.stderr || stale.stdout);
  assert.match(stale.stdout, /head SHA does not match expected SHA/);

  writeFileSync(file, JSON.stringify({ ...evidence(), expectedSha: otherSha, verifiedHeadSha: otherSha }));
  const matching = spawnSync(process.execPath, [script, file, sha, sha], { encoding: "utf8" });
  assert.equal(matching.status, 0, matching.stderr || matching.stdout);
  assert.deepEqual(JSON.parse(matching.stdout), { ok: true, errors: [] });
});

test("CLI validates evidence when invoked through a linked directory", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-release-evidence-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const link = join(dir, "scripts");
  const scripts = fileURLToPath(new URL("../scripts/", import.meta.url));
  symlinkSync(scripts, link, process.platform === "win32" ? "junction" : "dir");

  const script = join(link, "release-evidence.ts");
  const file = join(dir, "evidence.json");
  writeFileSync(file, "{}");
  const result = spawnSync(process.execPath, [script, file, sha, sha], { encoding: "utf8" });
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stdout, /workflow_runs must be an array/);
});
