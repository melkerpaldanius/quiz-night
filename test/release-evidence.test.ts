import assert from "node:assert/strict";
import test from "node:test";
import { verifyReleaseEvidence } from "../scripts/release-evidence.mjs";

const sha = "d93ddfdb1272879cb1d2ed150d85ec08382b93af";
const workflows = [
  [".github/workflows/checks.yml", 467422792, ["checks", "phones (firefox)", "phones (webkit)"]],
  [".github/workflows/release-check.yml", 467641949, ["source-tests", "package", "launch (windows-latest)", "zip-rehearsal", "rehearse"]],
  [".github/workflows/security-advisory.yml", 470875770, ["zizmor"]],
];

function evidence() {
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
  const cases = [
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
    (input) => { input.workflow_runs[0].jobs.pop(); },
    (input) => { input.workflow_runs[0].jobs.push({ ...input.workflow_runs[0].jobs[0] }); },
  ];
  for (const alter of cases) {
    const input = evidence();
    alter(input);
    assert.equal(verifyReleaseEvidence({ expectedSha: sha, verifiedHeadSha: sha, ...input }).ok, false);
  }
});

test("requires exact immutable SHA, main push identity, latest attempt, and exact jobs", () => {
  const alterations = [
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
    (input) => { input.workflow_runs[0].jobs.push({ ...input.workflow_runs[0].jobs[0], id: 8, name: "unexpected" }); },
    (input) => { input.workflow_runs[1].jobs[0].id = input.workflow_runs[0].jobs[0].id; },
  ];
  for (const alter of alterations) {
    const input = { expectedSha: sha, verifiedHeadSha: sha, ...evidence() };
    alter(input);
    assert.equal(verifyReleaseEvidence(input).ok, false);
  }
});
