import { execFileSync } from "node:child_process";

const fallow = "fallow@4.0.1";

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
      `Functions exceed 60 lines. Run npx ${fallow} health to inspect them.`,
    );
  return { score, goalMet: score > 95 };
}

type Finding = {
  rule: string;
  location: { path: string; line: number };
  details: {
    from_zone?: string;
    to_zone?: string;
    files?: string[];
    matched?: string;
    message?: string;
  };
};
type Layers = {
  total_findings?: number;
  findings?: Finding[];
  // Says so when there are no layers to check. The counts are zero then too.
  workspace_diagnostics?: { kind: string }[];
};

function describe({ rule, location, details }: Finding) {
  const { from_zone, to_zone, files, matched, message } = details;
  const reason = from_zone
    ? `${from_zone} must not import ${to_zone}.`
    : files
      ? files.join(" → ")
      : `${matched}. ${message}`;
  return `${location.path}:${location.line} ${rule}: ${reason}`;
}

export function checkLayers(report: Layers) {
  const { findings, total_findings, workspace_diagnostics = [] } = report;
  if (
    !findings ||
    findings.length !== total_findings ||
    workspace_diagnostics.some(({ kind }) => kind.endsWith("not-configured"))
  )
    throw Error("Fallow returned an incomplete check of the layers.");
  if (findings.length) throw Error(findings.map(describe).join("\n"));
}

if (import.meta.main) {
  const npm = process.env.npm_execpath;
  if (!npm) throw Error("Run npm run quality.");
  const run = (...args: string[]) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          ...[npm, "exec", "--yes", "--", fallow, ...args],
          ...["--format", "json", "--no-findings-gate"],
        ],
        { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      ),
    );
  checkLayers(run("architecture"));
  // Request vital signs without adding history-dependent hotspot penalties.
  const health = run("health", "--score", "--complexity");
  const { score, goalMet } = checkQuality(health);
  const status = goalMet ? "Goal met." : "Passed. Aim for a score above 95.";
  console.log(
    `Fallow ${score}/100. ${status} No functions exceed 60 lines, and every import stays within its layer.`,
  );
}
