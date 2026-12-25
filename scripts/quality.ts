import { execFileSync } from "node:child_process";

type Health = {
  health_score?: { score: number };
  vital_signs?: { functions_over_60_loc_per_k: number };
  summary?: { functions_analyzed: number; max_unit_size_threshold: number };
};

export function checkQuality(report: Health) {
  const score = report.health_score?.score;
  const oversized = report.vital_signs?.functions_over_60_loc_per_k;
  if (
    !report.summary?.functions_analyzed ||
    report.summary.max_unit_size_threshold !== 60 ||
    typeof score !== "number" ||
    !Number.isFinite(score) ||
    typeof oversized !== "number" ||
    !Number.isFinite(oversized)
  )
    throw Error("Fallow returned an incomplete or incompatible analysis.");
  if (score < 90) throw Error(`Fallow score ${score} is below 90.`);
  if (oversized !== 0)
    throw Error(
      "Functions exceed 60 lines. Run npx fallow@4.0.1 health to inspect them.",
    );
  return { score, goalMet: score > 95 };
}

if (import.meta.main) {
  const npm = process.env.npm_execpath;
  if (!npm) throw Error("Run npm run quality.");
  // Request vital signs without adding history-dependent hotspot penalties.
  const json = execFileSync(
    process.execPath,
    [
      npm,
      "exec",
      "--yes",
      "--",
      "fallow@4.0.1",
      "health",
      "--score",
      "--complexity",
      "--format",
      "json",
      "--no-findings-gate",
    ],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const { score, goalMet } = checkQuality(JSON.parse(json));
  const status = goalMet ? "Goal met." : "Passed. Aim for a score above 95.";
  console.log(`Fallow ${score}/100. ${status} No functions exceed 60 lines.`);
}
