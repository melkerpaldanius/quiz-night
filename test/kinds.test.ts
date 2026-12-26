import { test } from "node:test";
import assert from "node:assert/strict";
import { traits } from "../src/kinds.ts";
import { blank, hasChoiceKey } from "../src/quizDraft.ts";
import { awardsPoints, hasKey, valid } from "../src/scoring.ts";
import { kinds, type Kind } from "../src/types.ts";

const all: Kind[] = [...kinds, "title"];
const those = (rule: (type: Kind) => boolean) => all.filter(rule).join(" ");

test("the host knows the answer to these types, and nobody else gives points", () => {
  const known = "single multi boolean picture text number order spot";
  assert.equal(
    those((type) => hasKey(blank(type))),
    known,
  );
  // A popular vote has no key. The room decides who wins.
  assert.equal(
    those((type) => awardsPoints(blank(type))),
    known.replace("picture", "picture popular"),
  );
  assert.equal(those(hasChoiceKey), "single multi boolean picture");
});

test("a new question starts with the answers and the key of its type", () => {
  const start = (type: Kind) => {
    const { options, correct } = blank(type);
    return [options.length, correct];
  };
  for (const type of ["single", "multi", "boolean", "picture"] as const)
    assert.deepEqual(start(type), [2, [0]], type);
  for (const type of ["poll", "anonymous", "popular", "favorites", "ratings"])
    assert.deepEqual(start(type as Kind), [2, []], type);
  assert.deepEqual(start("ends"), [1, []]);
  assert.deepEqual(start("order"), [2, [0, 1]]);
  for (const type of ["text", "number"] as const)
    assert.deepEqual(start(type), [0, ""], type);
  for (const type of ["rating", "cloud", "open", "spot", "title"] as const)
    assert.deepEqual(start(type), [0, []], type);
});

test("only these types take a written answer", () => {
  assert.equal(
    those((type) => valid(blank(type), "12")),
    "text number cloud open",
  );
});

test("a type that nobody has decided on does not compile", () => {
  const { spot: _, ...undecided } = traits;
  // @ts-expect-error The type checker wants an entry for every type.
  const all: typeof traits = undecided;
  assert.equal(all.spot, undefined);
});

test("a page from before an update gives no points for a type it does not know", () => {
  const later = { ...blank("poll"), type: "later" as Kind };
  assert.equal(hasKey(later), false);
  assert.equal(awardsPoints(later), false);
  assert.equal(valid(later, [0]), true);
});
