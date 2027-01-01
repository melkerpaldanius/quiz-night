import assert from "node:assert/strict";
import { test } from "node:test";
import {
  migrationConfirmation,
  matchMigrationTarget,
} from "../src/migrationConfirmation.ts";

test("migration requires explicit apply and a target confirmation", () => {
  for (const args of [
    [],
    ["--apply"],
    ["--target", "db.invalid/quiz"],
    ["--apply", "--target", ""],
    ["--apply", "--target", "db.invalid/quiz", "extra"],
  ])
    assert.throws(() => migrationConfirmation(args));
  assert.equal(
    migrationConfirmation(["--apply", "--target", "db.invalid/quiz"]),
    "db.invalid/quiz",
  );
});
test("confirmed target must match the direct URL host and database", () => {
  assert.doesNotThrow(() =>
    matchMigrationTarget(
      "postgres://sample:synthetic@db.invalid/quiz",
      "db.invalid/quiz",
    ),
  );
  assert.throws(() =>
    matchMigrationTarget(
      "postgres://sample:synthetic@db.invalid/other",
      "db.invalid/quiz",
    ),
  );
  assert.throws(() =>
    matchMigrationTarget(
      "postgres://sample:synthetic@db-pooler.invalid/quiz",
      "db-pooler.invalid/quiz",
    ),
  );
});
