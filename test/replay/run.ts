import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { capture, difference } from "./compare.ts";

const args = process.argv.slice(2);
const [baseline, candidate = "."] = args.filter((arg) => arg !== "--package");
assert.ok(
  baseline,
  "Usage: npm run test:replay -- /path/to/baseline [candidate] [--package]",
);
const expected = capture(resolve(baseline), true);
const actual = capture(resolve(candidate), true);
const mismatch = difference(expected, actual);
assert.equal(mismatch, undefined);
console.log("Full live, file, report and storage replay matched.");
if (args.includes("--package"))
  for (const cwd of [baseline, candidate])
    execFileSync(process.execPath, ["test/launcher.mjs"], {
      cwd,
      stdio: "inherit",
    });
