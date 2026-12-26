import test from "node:test";
import assert from "node:assert/strict";
import { animals, isAnimal, pickAnimal } from "../src/animals.ts";

test("there are twelve animals, and nothing else counts as one", () => {
  assert.equal(new Set(animals).size, 12);
  for (const animal of animals) {
    assert.ok(isAnimal(animal));
    assert.match(animal, /^[a-z]+$/);
  }
  for (const other of [
    "unicorn",
    "Fox",
    "",
    "constructor",
    "0",
    0,
    null,
    undefined,
    ["fox"],
    { fox: true },
  ])
    assert.equal(isAnimal(other), false, JSON.stringify(other));
});

test("each animal can come up by chance", () => {
  const seen = animals.map((_, i) => pickAnimal(() => i / 12));
  assert.deepEqual(seen, [...animals]);
  assert.equal(
    pickAnimal(() => 0.999999),
    animals[11],
  );
});
