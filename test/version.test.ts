import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (file: string) =>
  readFileSync(new URL("../" + file, import.meta.url), "utf8");
const { version } = JSON.parse(read("package.json"));
const releases = [
  ...read("CHANGELOG.md").matchAll(/^## (\d+)\.(\d+)\.(\d+) - (\S+)$/gm),
].map(([, major, minor, patch, date]) => ({
  numbers: [major, minor, patch].map(Number),
  name: [major, minor, patch].join("."),
  date,
}));

test("the version is semantic and the same in every file", () => {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
  assert.equal(releases[0]?.name, version, "newest entry in CHANGELOG.md");
});

test("the changelog lists each version once, newest first, one step at a time", () => {
  for (const [i, { numbers, name, date }] of releases.entries()) {
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/, name);
    const older = releases[i + 1]?.numbers;
    if (!older) continue;
    const [major, minor, patch] = older;
    const steps = [
      [major + 1, 0, 0],
      [major, minor + 1, 0],
      [major, minor, patch + 1],
    ].map((step) => step.join("."));
    assert.ok(steps.includes(name), name + " cannot follow " + older.join("."));
  }
});

test("a release tag names the version it was made from", (t) => {
  if (process.env.GITHUB_REF_TYPE !== "tag") return t.skip("not a tag");
  assert.equal(process.env.GITHUB_REF_NAME, "v" + version);
});
