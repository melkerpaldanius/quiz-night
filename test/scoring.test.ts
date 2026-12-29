import assert from "node:assert/strict";
import test from "node:test";
import {
  awardsPoints,
  breakdown,
  isLiveOnly,
  isNameless,
  isScored,
  numberFromInput,
  place,
  points,
  valid,
} from "../src/scoring.ts";
import { item } from "./question.ts";

test("all answer kinds validate and speed rewards only correct answers", () => {
  for (const type of [
    "single",
    "boolean",
    "picture",
    "poll",
    "anonymous",
  ] as const) {
    const q = item(2, type);
    assert.equal(
      points(q, [0], 0.5),
      type === "poll" || type === "anonymous" ? 0 : 750,
    );
    for (const bad of [[-1], [0, 1], [2], ["0"], null, ""])
      assert.equal(valid(q, bad), false);
  }
  const multi = item(3, "multi", [2, 0]);
  assert.equal(points(multi, [0, 2], 1), 1000);
  assert.equal(points(multi, [0], 1), 0);
  assert.equal(valid(multi, [0, 0, 2]), false);
  const order = item(2, "order", [1, 0]);
  assert.equal(valid(order, [0]), false);
  assert.equal(points(order, [0, 1], 1), 0);
  assert.equal(points(order, [1, 0], 0), 500);
  assert.equal(points(item(0, "number", "2"), "2.0", 1), 1000);
  assert.equal(valid(item(0, "number"), "Infinity"), false);
  assert.equal(points(item(0, "text", "Blue"), " BLUE ", 1), 1000);
  assert.equal(valid(item(0, "rating"), [0]), false);
  assert.equal(valid(item(0, "rating"), [5]), true);
  assert.equal(valid(item(0, "cloud"), " "), false);
  assert.equal(points(item(0, "cloud"), "gold", 1), 0);
});

test("numeric scoring preserves exact decimals, signs and exponents", () => {
  const q = item(0, "number", "9007199254740993");
  assert.equal(points(q, "9007199254740992", 1), 0);
  assert.equal(points(q, "+090071992547409.9300E2", 1), 1000);
  assert.equal(
    points(item(0, "number", "0.123456789012345678"), ".123456789012345679", 1),
    0,
  );
  assert.equal(points(item(0, "number", "-.10"), "-1e-1", 1), 1000);
  assert.equal(points(item(0, "number", "-0.0000"), "0", 1), 1000);
  for (const invalid of ["0x2", "0b10", ".", "-.", "1e", "12 3"])
    assert.equal(valid(q, invalid), false);
});

test("a typed number is sent with a point, a plain minus and every digit", () => {
  const q = item(0, "number");
  for (const [typed, sent] of [
    ["3,5", "3.5"],
    ["−7", "-7"],
    [" 12 ", "12"],
    [" −3,5 ", "-3.5"],
    ["007,50", "007.50"],
    ["0,1234567890123456789", "0.1234567890123456789"],
  ]) {
    const answer = numberFromInput(typed);
    assert.equal(answer, sent, `typed "${typed}"`);
    assert.equal(valid(q, answer), true, `typed "${typed}"`);
  }
});

test("a typed number with a thousands separator, several commas or no digits is refused", () => {
  const q = item(0, "number");
  for (const typed of [
    "1.000,5",
    "1,000.5",
    "1 000",
    "1,2,3",
    "3,,5",
    ",",
    "",
    "  ",
  ])
    assert.equal(valid(q, numberFromInput(typed)), false, `typed "${typed}"`);
});

test("only the form reads a decimal comma and a typographic minus, not the server", () => {
  const q = item(0, "number", "3.5");
  for (const unread of ["3,5", "−7"]) {
    assert.equal(valid(q, unread), false, unread);
    assert.equal(points(q, unread, 1), 0, unread);
  }
});

test("breakdown counts only fully correct answers and distinguishes skipped", () => {
  const question = item(3, "multi", [1, 2]);
  assert.equal(isScored(question), true);
  assert.equal(isScored(item(2, "anonymous", [])), false);
  assert.deepEqual(
    breakdown(
      question,
      [
        { answer: [1], points: 0 },
        { answer: [2, 1], points: 700 },
      ],
      3,
    ),
    { correct: 1, wrong: 1, skipped: 1 },
  );
});

test("ties share their place and leave the next ordinal unoccupied", () => {
  const ranks = [1000, 1000, 998, 990, 990, 0].map((score, i) => ({
    name: String(i),
    score,
  }));
  assert.deepEqual(
    ranks.map((r) => place(ranks, r.score)),
    [1, 1, 3, 4, 4, 6],
  );
});

test("legacy integer keys accept exact decimal votes without changing player syntax", () => {
  for (const [key, decimal] of [
    ["0x11", "17"],
    ["0B11", "3"],
    ["0o11", "9"],
    ["  0X20000000000001  ", "9007199254740993"],
  ]) {
    const q = item(0, "number", key);
    assert.equal(valid(q, decimal), true);
    assert.equal(points(q, decimal, 1), 1000);
    assert.equal(points(q, (BigInt(decimal) - 1n).toString(), 1), 0);
    assert.equal(valid(q, key), false);
    assert.equal(points(q, key, 1), 0);
  }
  for (const key of ["0x", "0x!!", "0b12", "0o18", "-0x1", "+0x3", "NaN"]) {
    assert.equal(points(item(0, "number", key), "0", 1), 0);
  }
});

test("scoring clamps remaining time to the allowed range", () => {
  assert.equal(points(item(), [0], 1.2), 1000);
  assert.equal(points(item(), [0], -0.01), 500);
  assert.equal(points(item(), [1], 1.2), 0);
});
test("word clouds and text answers enforce their separate length limits", () => {
  for (const [type, max] of [
    ["cloud", 40],
    ["text", 180],
  ] as const) {
    const q = item(0, type, "");
    assert.ok(valid(q, "a".repeat(max)));
    assert.equal(valid(q, "a".repeat(max + 1)), false);
  }
});
test("anonymous results count skips and never assign right or wrong answers", () => {
  assert.deepEqual(
    breakdown(item(2, "anonymous", []), [{ answer: [0], points: 0 }], 3),
    { correct: 0, wrong: 0, skipped: 2 },
  );
});

test("whoever wrote a hidden word did not skip, even when no word is left", () => {
  const cloud = item(0, "cloud", []);
  const word = { answer: "Tea", points: 0 };
  // Three of four players answered.
  for (const shown of [[word, word, word], [word], []])
    assert.equal(breakdown(cloud, shown, 4, 3).skipped, 1);
});

test("a popular vote counts who voted with the winner and who was outvoted", () => {
  const results = [
    { answer: [1], points: 1000 },
    { answer: [1], points: 1000 },
    { answer: [0], points: 0 },
  ];
  assert.deepEqual(breakdown(item(2, "popular", [1]), results, 5), {
    correct: 2,
    wrong: 1,
    skipped: 2,
  });
});

test("every group size from 1 to 100 gives tied players the same competition rank", () => {
  for (let size = 1; size <= 100; size++) {
    // Pair places 2/3, 4/5, etc. so ties straddle standings page boundaries.
    const ranks = Array.from({ length: size }, (_, i) => ({
      name: "Player " + i,
      score: 1000 - Math.ceil(i / 2),
    }));
    for (const { score } of ranks) {
      const ahead = ranks.filter((r) => r.score > score).length;
      assert.equal(place(ranks, score), ahead + 1, "room of " + size);
    }
  }
});

test("scored rounds and polls account for every player at each attendance and response count", () => {
  const question = item(2);
  const poll = item(2, "poll", []);
  const votes = Array.from({ length: 100 }, (_, i) => ({
    answer: [i % 2],
    points: i % 2 === 0 ? 500 : 0,
  }));
  for (let size = 1; size <= 100; size++) {
    for (let count = 0; count <= size; count++) {
      const results = votes.slice(0, count);
      const skipped = size - count;
      assert.deepEqual(breakdown(question, results, size), {
        correct: Math.ceil(count / 2),
        wrong: Math.floor(count / 2),
        skipped,
      });
      assert.deepEqual(breakdown(poll, results, size), {
        correct: 0,
        wrong: 0,
        skipped,
      });
    }
  }
});

// Generate every nonempty selection in every possible tap order.
function* selections(
  remaining: number[],
  chosen: number[] = [],
): Generator<number[]> {
  for (const index of remaining) {
    const next = [...chosen, index];
    yield next;
    yield* selections(
      remaining.filter((value) => value !== index),
      next,
    );
  }
}

test("multi-select accepts exactly the same set, ordering accepts exactly the same sequence", () => {
  for (const size of [2, 3, 4]) {
    const choices = Array.from({ length: size }, (_, i) => i);
    const answers = [...selections(choices)];
    const setKey = (xs: number[]) => xs.toSorted().join(",");
    for (const key of answers) {
      const multi = item(size, "multi", key);
      const order = item(size, "order", key);
      for (const answer of answers) {
        const example = `key [${key}], answer [${answer}]`;
        assert.equal(
          points(multi, answer, 1),
          setKey(answer) === setKey(key) ? 1000 : 0,
          example,
        );
        if (key.length === size) {
          assert.equal(valid(order, answer), answer.length === size, example);
          assert.equal(
            points(order, answer, 1),
            answer.join(",") === key.join(",") ? 1000 : 0,
            example,
          );
        }
      }
    }
  }
});

test("repeated or out-of-range choices never count as a vote", () => {
  for (const size of [2, 3, 4]) {
    const choices = Array.from({ length: size }, (_, i) => i);
    for (const type of ["multi", "order", "favorites"] as const) {
      const q = item(size, type, choices);
      for (const answer of selections(choices)) {
        for (const extra of [...answer, -1, size]) {
          const invalid = [...answer, extra];
          assert.equal(
            valid(q, invalid),
            false,
            `${type} of ${size}: [${invalid}]`,
          );
          assert.equal(points(q, invalid, 1), 0);
        }
      }
    }
  }
});

test("open answers take 180 characters, give no points and hide names by default", () => {
  const open = { ...item(0, "open", []), options: [] };
  for (const answer of ["x", "é".repeat(180), "🏝️ and a book"])
    assert.ok(valid(open, answer), answer);
  for (const answer of ["", "  ", "x".repeat(181), 7, null, ["x"], [0]])
    assert.ok(!valid(open, answer), JSON.stringify(answer));
  assert.equal(points(open, "x", 1), 0);
  assert.equal(awardsPoints(open), false);
  const named = { ...open, named: true };
  // An answer without a name needs a room to hide in.
  for (const [q, nameless] of [
    [open, true],
    [named, false],
    [item(2, "anonymous", []), true],
    [{ ...item(2, "poll", []), named: false }, false],
  ] as const) {
    assert.equal(isNameless(q), nameless);
    assert.equal(isLiveOnly(q), nameless);
  }
});

test("wide speed awards 1–1000 for correct answers and retains golden and wrong scoring", () => {
  const q = item();
  for (const [left, expected] of [
    [0, 1],
    [0.25, 251],
    [0.5, 501],
    [1, 1000],
  ] as const) {
    assert.equal(points(q, [0], left, "wide"), expected);
    assert.equal(
      points({ ...q, golden: true }, [0], left, "wide"),
      expected * 2,
    );
    assert.equal(points(q, [1], left, "wide"), 0);
  }
  assert.equal(points(q, [0], 0.5), 750);
});
