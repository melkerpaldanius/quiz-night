import { test } from "node:test";
import assert from "node:assert/strict";
import { cover, coverage, everyRow, groupsOf } from "./pairs.ts";

const factors = {
  drink: ["tea", "coffee", "water"],
  milk: ["no", "yes"],
  sugar: ["no", "yes"],
  cup: ["small", "large"],
} as const;
const sensible = everyRow(factors).filter(
  ({ drink, milk }) => drink !== "water" || milk === "no",
);
const pairs = groupsOf(Object.keys(factors), 2);

test("every row has one value per factor, and none comes twice", () => {
  const rows = everyRow(factors);
  assert.equal(rows.length, 3 * 2 * 2 * 2);
  assert.equal(new Set(rows.map((row) => JSON.stringify(row))).size, 24);
  assert.deepEqual(rows[0], {
    drink: "tea",
    milk: "no",
    sugar: "no",
    cup: "small",
  });
});

test("few rows hold every pair that the constraints allow, and none that they forbid", () => {
  const chosen = cover(sensible, pairs);
  const { possible, covered, missing } = coverage(chosen, sensible, pairs);
  assert.equal(pairs.length, 6);
  // 6 + 6 + 6 + 4 + 4 + 4 pairs, without water with milk.
  assert.equal(possible, 29);
  assert.equal(covered, 29);
  assert.deepEqual(missing, []);
  assert.ok(chosen.length <= 8, `${chosen.length} rows`);
  for (const row of chosen) assert.ok(sensible.includes(row));
});

test("a pair that no row holds is reported by name", () => {
  const without = sensible.filter(
    ({ drink, sugar }) => drink !== "tea" || sugar === "no",
  );
  const { covered, missing } = coverage(without, sensible, pairs);
  assert.equal(covered, 28);
  assert.deepEqual(missing, ["drink=tea sugar=yes"]);
});

test("groups of three are covered beside the pairs", () => {
  const groups = [...pairs, ["drink", "milk", "sugar"]];
  const chosen = cover(sensible, groups);
  assert.deepEqual(coverage(chosen, sensible, groups).missing, []);
  assert.ok(chosen.length >= 10);
});

test("a value that hides another one does not count for it", () => {
  // Nobody tastes sugar in water, so another drink has to show it.
  const shows = ({ drink }: (typeof sensible)[number], group: string[]) =>
    drink !== "water" || !group.includes("sugar") || group.includes("drink");
  const bare = sensible.filter(
    ({ drink, sugar, cup }) =>
      drink === "water" || sugar === "no" || cup === "small",
  );
  assert.deepEqual(coverage(bare, sensible, pairs).missing, []);
  assert.deepEqual(coverage(bare, sensible, pairs, shows).missing, [
    "sugar=yes cup=large",
  ]);
  const chosen = cover(sensible, pairs, shows);
  assert.deepEqual(coverage(chosen, sensible, pairs, shows).missing, []);
});

test("the choice is the same every time", () => {
  assert.deepEqual(cover(sensible, pairs), cover([...sensible], pairs));
});
