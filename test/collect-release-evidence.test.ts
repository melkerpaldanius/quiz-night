import assert from "node:assert/strict";
import test from "node:test";
import { collectReleaseEvidence } from "../scripts/collect-release-evidence.ts";

const sha = "a".repeat(40);
const otherSha = "b".repeat(40);
const repo = "/repos/melkerpaldanius/quiz-night";
const refPath = `${repo}/git/ref/heads/main`;
const runPath = `${repo}/actions/runs`;
const workflows = [
  [467422792, "checks.yml", ["checks", "phones (firefox)", "phones (webkit)"]],
  [467641949, "release-check.yml", ["source-tests", "package", "launch (windows-latest)", "zip-rehearsal", "rehearse"]],
  [470875770, "security-advisory.yml", ["zizmor"]],
] as const;

function makeRun(id: number, file: string) {
  return {
    id, workflow_id: id, path: `.github/workflows/${file}@refs/heads/main`,
    head_sha: sha, head_branch: "main", event: "push",
    status: "completed", conclusion: "success", run_attempt: 2,
  };
}

type Scenario = {
  initialHead?: string;
  finalHead?: string;
  extraRun?: boolean;
  duplicateRun?: boolean;
  repeatChange?: Partial<ReturnType<typeof makeRun>>;
  incompleteRuns?: boolean;
  incompleteJobs?: boolean;
  staleJob?: boolean;
  jobConclusion?: string;
};

function fixture(scenario: Scenario = {}) {
  let refs = 0;
  let lists = 0;
  const calls: string[] = [];
  const fake: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(init?.redirect, "error");
    assert.ok(init?.signal instanceof AbortSignal);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic");
    assert.equal(url.href.includes("synthetic"), false);
    if (url.pathname === refPath) {
      const tip = ++refs === 1 ? scenario.initialHead : scenario.finalHead;
      return Response.json({ ref: "refs/heads/main", object: { type: "commit", sha: tip ?? sha } });
    }
    if (url.pathname === runPath) {
      assert.deepEqual(Object.fromEntries(url.searchParams), { head_sha: sha, event: "push", per_page: "100" });
      const runs = workflows.map(([id, file]) => makeRun(id, file));
      if (scenario.extraRun) runs.push(makeRun(42, "unexpected.yml"));
      if (scenario.duplicateRun) runs[1] = { ...runs[0] };
      if (++lists === 2) {
        Object.assign(runs[0], scenario.repeatChange);
        runs.reverse();
      }
      return Response.json({ total_count: runs.length + Number(!!scenario.incompleteRuns), workflow_runs: runs });
    }
    const match = url.pathname.match(/^\/repos\/melkerpaldanius\/quiz-night\/actions\/runs\/(\d+)\/attempts\/2\/jobs$/);
    assert.ok(match, `unexpected request ${url.pathname}`);
    assert.equal(url.search, "?per_page=100");
    const runId = Number(match[1]);
    const names = workflows.find(([id]) => id === runId)?.[2] ?? ["unexpected"];
    const jobs = names.map((name, index) => ({
      id: runId * 10 + index, run_id: runId, name,
      head_sha: scenario.staleJob ? otherSha : sha,
      status: "completed", conclusion: scenario.jobConclusion ?? "success",
    }));
    return Response.json({ total_count: jobs.length + Number(!!scenario.incompleteJobs), jobs });
  };
  return { fake, calls };
}

const collect = (scenario: Scenario) => collectReleaseEvidence(sha, fixture(scenario).fake, "synthetic");

test("collects the complete push-run list and rechecks it after fetching latest-attempt jobs", async () => {
  const { fake, calls } = fixture();
  assert.deepEqual(await collectReleaseEvidence(sha, fake, "synthetic"), { ok: true, errors: [] });
  const list = `${runPath}?head_sha=${sha}&event=push&per_page=100`;
  assert.deepEqual(calls, [
    refPath, list,
    ...workflows.map(([id]) => `${runPath}/${id}/attempts/2/jobs?per_page=100`),
    list, refPath,
  ]);
});

test("rejects initial and final main head mismatches", async () => {
  const { fake, calls } = fixture({ initialHead: otherSha });
  await assert.rejects(collectReleaseEvidence(sha, fake, "synthetic"), /main head differs/i);
  assert.deepEqual(calls, [refPath]);
  await assert.rejects(collect({ finalHead: otherSha }), /main head changed/i);
});

test("rejects changes to run metadata after fetching jobs", async () => {
  for (const repeatChange of [
    { run_attempt: 3 }, { id: 42 }, { status: "in_progress" }, { conclusion: "failure" },
    { head_sha: otherSha }, { head_branch: "topic" }, { event: "pull_request" },
    { path: ".github/workflows/other.yml" }, { workflow_id: 42 },
  ]) {
    await assert.rejects(collect({ repeatChange }), /run metadata changed/i);
  }
});

test("rejects incomplete or ambiguous run and job collections", async () => {
  await assert.rejects(collect({ incompleteRuns: true }), /incomplete/i);
  await assert.rejects(collect({ incompleteJobs: true }), /incomplete/i);
  await assert.rejects(collect({ duplicateRun: true }), /duplicate/i);
});

test("the verifier sees extra workflows and rejects stale, failed and skipped jobs", async () => {
  const extra = await collect({ extraRun: true });
  assert.equal(extra.ok, false);
  assert.match(extra.errors.join("\n"), /expected exactly 3 workflow runs/);
  for (const scenario of [{ staleJob: true }, { jobConclusion: "failure" }, { jobConclusion: "skipped" }]) {
    assert.equal((await collect(scenario)).ok, false);
  }
});

test("rejects redirects, errors and pagination", async () => {
  const rejected = [
    new Response(null, { status: 302 }),
    new Response(null, { status: 403 }),
    Response.json({}, { headers: { link: '<https://example.invalid>; rel="next"' } }),
  ];
  for (const response of rejected) {
    await assert.rejects(collectReleaseEvidence(sha, async () => response), /unavailable or paginated/i);
  }
});
