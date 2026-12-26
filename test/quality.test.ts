import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { checkLayers, checkQuality } from "../scripts/quality.ts";

function report(score: number, oversizedRate: number) {
  return {
    health_score: { score },
    vital_signs: { functions_over_60_loc_per_k: oversizedRate },
    summary: { functions_analyzed: 1500, max_unit_size_threshold: 60 },
  };
}

test("a score of exactly 90 passes with no oversized functions", () => {
  assert.doesNotThrow(() => checkQuality(report(90, 0)));
  assert.throws(() => checkQuality(report(89.9, 0)), /90/);
});

test("one oversized function fails even with a high score", () => {
  assert.throws(() => checkQuality(report(97, 0.7)), /60 lines/);
});

test("an incomplete or empty analysis cannot pass", () => {
  assert.throws(() => checkQuality({}), /incomplete/);
  const empty = report(100, 0);
  empty.summary.functions_analyzed = 0;
  assert.throws(() => checkQuality(empty), /incomplete/);
});

test("the advisory goal requires more than 95 without raising the minimum", () => {
  for (const score of [90, 95, 95.1]) {
    assert.deepEqual(checkQuality(report(score, 0)), {
      score,
      goalMet: score === 95.1,
    });
  }
});

// What `fallow architecture` prints when nothing is wrong.
const clean = { kind: "architecture", total_findings: 0, findings: [] };

test("imports that stay within their layer pass", () => {
  assert.doesNotThrow(() => checkLayers(clean));
});

test("an import that crosses the layers fails and says where it is", () => {
  const crossing = {
    rule: "boundary-violation",
    severity: "error",
    location: { path: "src/quiz.ts", line: 5 },
    details: { from_zone: "rules", to_zone: "browser" },
  };
  const pure = {
    rule: "policy-violation",
    // Fallow only warns about a forbidden import unless it is told otherwise.
    severity: "warn",
    location: { path: "src/teams.ts", line: 1 },
    details: { matched: "react", message: "Rules stay independent." },
  };
  const report = { ...clean, total_findings: 2, findings: [crossing, pure] };
  assert.throws(() => checkLayers(report), {
    message:
      "src/quiz.ts:5 boundary-violation: rules must not import browser.\n" +
      "src/teams.ts:1 policy-violation: react. Rules stay independent.",
  });
});

test("a circular import fails and names the files in it", () => {
  const circle = {
    rule: "circular-dependency",
    location: { path: "src/text.ts", line: 2 },
    details: { files: ["src/text.ts", "src/answers.ts"] },
  };
  assert.throws(
    () => checkLayers({ ...clean, total_findings: 1, findings: [circle] }),
    /src\/text\.ts:2 circular-dependency: src\/text\.ts → src\/answers\.ts/,
  );
});

test("layers that were never measured cannot pass", () => {
  assert.throws(() => checkLayers({}), /incomplete/);
  assert.throws(
    () => checkLayers({ ...clean, total_findings: 1 }),
    /incomplete/,
  );
  for (const kind of ["boundaries-not-configured", "rule-packs-not-configured"])
    assert.throws(
      () => checkLayers({ ...clean, workspace_diagnostics: [{ kind }] }),
      /incomplete/,
    );
});

test("the layers name only files that exist, and leave the rest to the rules", () => {
  const { boundaries } = JSON.parse(readFileSync(".fallowrc.json", "utf8"));
  const zones: { name: string; patterns: string[] }[] = boundaries.zones;
  assert.deepEqual(
    zones.map(({ name }) => name),
    ["server", "browser", "rules"],
  );
  const files = zones.flatMap(({ patterns }) =>
    patterns.filter((pattern) => !pattern.includes("*")),
  );
  assert.ok(
    files.includes("src/store.ts") && files.includes("src/download.ts"),
  );
  for (const file of files) assert.ok(existsSync(file), file + " is missing");
  // The last zone gets every file that no other zone names.
  assert.deepEqual(zones[2].patterns, ["src/*.ts"]);
});
