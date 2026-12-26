import test from "node:test";
import assert from "node:assert/strict";
import { answerText, withoutAnswer } from "../src/answers.ts";
import { averageTexts } from "../src/averages.ts";
import { changeQuestionType } from "../src/draft.ts";
import { combineOrders } from "../src/favorites.ts";
import { mixOrdering } from "../src/mix.ts";
import { practiceFeedback, practiceScore } from "../src/practice.ts";
import { blank, validate } from "../src/quiz.ts";
import { describeRound } from "../src/report.ts";
import {
  awardsPoints,
  breakdown,
  isLiveOnly,
  isScored,
  points,
  valid,
} from "../src/scoring.ts";
import { ownResults } from "../src/secrecy.ts";
import { answersCsv } from "../src/standings.ts";
import type { Kind, Question } from "../src/types.ts";
import { openHeadline } from "../src/verdicts.ts";
import { item } from "./question.ts";

const votes = (...orders: number[][]) => orders.map((answer) => ({ answer }));
const places = (count: number, ...orders: number[][]) =>
  combineOrders(count, votes(...orders)).map(({ index, place }) => [
    index,
    place,
  ]);

// Orders that look random and are the same in every run.
function crowd(size: number, count: number) {
  let seed = size * 31 + count;
  const next = (max: number) =>
    (seed = (seed * 1103515245 + 12345) % 2147483648) % max;
  return Array.from({ length: size }, () => {
    const left = Array.from({ length: count }, (_, i) => i);
    return Array.from({ length: count }, () =>
      left.splice(next(left.length), 1).at(0)!,
    );
  });
}

test("one voter decides the whole order", () => {
  assert.deepEqual(combineOrders(3, votes([2, 0, 1])), [
    { index: 2, place: 1, shared: false, average: 1 },
    { index: 0, place: 2, shared: false, average: 2 },
    { index: 1, place: 3, shared: false, average: 3 },
  ]);
});

test("without votes there is no order to show", () => {
  assert.deepEqual(combineOrders(4, []), []);
  assert.deepEqual(averageTexts([]), []);
});

test("every place counts, not only who is first", () => {
  // Option 0 has the most first places, and option 1 is liked by everyone.
  const orders = [
    [0, 1, 2],
    [0, 1, 2],
    [0, 1, 2],
    [1, 2, 0],
    [1, 2, 0],
  ];
  assert.deepEqual(places(3, ...orders), [
    [1, 1],
    [0, 2],
    [2, 3],
  ]);
  assert.deepEqual(
    combineOrders(3, votes(...orders)).map(({ average }) => average),
    [1.6, 1.8, 2.6],
  );
});

test("two opposite votes cancel out, and everything shares the first place", () => {
  for (const order of [
    [0, 1],
    [2, 0, 1],
    [0, 1, 2, 3, 4, 5],
  ]) {
    const combined = combineOrders(
      order.length,
      votes(order, order.toReversed()),
    );
    assert.deepEqual(
      combined,
      order.map((_, index) => ({
        index,
        place: 1,
        shared: true,
        average: (order.length + 1) / 2,
      })),
    );
  }
});

test("a tie shares its place and leaves the next one empty", () => {
  const combined = combineOrders(4, votes([3, 1, 0, 2], [3, 0, 1, 2]));
  assert.deepEqual(
    combined.map(({ index, place, shared }) => [index, place, shared]),
    [
      [3, 1, false],
      [0, 2, true],
      [1, 2, true],
      [2, 4, false],
    ],
  );
});

test("in rooms from 1 to 100 the order follows the average place, whoever votes first", () => {
  for (let size = 1; size <= 100; size++) {
    const count = 2 + (size % 5);
    const orders = crowd(size, count);
    const combined = combineOrders(count, votes(...orders));
    const total = (index: number) =>
      orders.reduce((sum, order) => sum + order.indexOf(index) + 1, 0);
    assert.deepEqual(
      combined.map(({ index }) => index).sort(),
      Array.from({ length: count }, (_, i) => i),
    );
    for (const { index, place, shared, average } of combined) {
      const where = `option ${index} in a room of ${size}`;
      assert.equal(average, total(index) / size, where);
      const others = combined.filter((other) => other.index !== index);
      assert.equal(
        place,
        1 + others.filter((o) => total(o.index) < total(index)).length,
        where,
      );
      assert.equal(
        shared,
        others.some((o) => total(o.index) === total(index)),
        where,
      );
    }
    const late = [...orders.slice(size >> 1), ...orders.slice(0, size >> 1)];
    for (const other of [orders.toReversed(), late])
      assert.deepEqual(combineOrders(count, votes(...other)), combined);
  }
});

test("a lead of one place among 100 voters is no tie, and the numbers show it", () => {
  const half = Array.from({ length: 50 }, () => [
    [0, 1, 2],
    [1, 0, 2],
  ]).flat();
  const combined = combineOrders(3, votes(...half.slice(1), [1, 2, 0]));
  assert.deepEqual(
    combined.map(({ index, shared }) => [index, shared]),
    [
      [1, false],
      [0, false],
      [2, false],
    ],
  );
  assert.deepEqual(averageTexts(combined), ["1.49", "1.52", "2.99"]);
});

test("averages have one decimal unless that hides a difference", () => {
  const texts = (count: number, ...orders: number[][]) =>
    averageTexts(combineOrders(count, votes(...orders)));
  assert.deepEqual(texts(2, [1, 0]), ["1.0", "2.0"]);
  assert.deepEqual(texts(2, [0, 1], [1, 0]), ["1.5", "1.5"]);
  assert.deepEqual(texts(3, [0, 1, 2], [0, 2, 1], [1, 0, 2]), [
    "1.3",
    "2.0",
    "2.7",
  ]);
  for (let size = 1; size <= 100; size++)
    for (const count of [2, 6]) {
      const combined = combineOrders(count, votes(...crowd(size, count)));
      assert.equal(
        new Set(averageTexts(combined)).size,
        new Set(combined.map(({ place }) => place)).size,
        `${count} options in a room of ${size}`,
      );
    }
});

const favorites = (count = 3): Question => item(count, "favorites", []);
const named = (name: string, answer: number[]) => ({ name, answer, points: 0 });

test("a vote places every option exactly once", () => {
  for (const count of [2, 3, 6]) {
    const q = favorites(count);
    const all = Array.from({ length: count }, (_, i) => i);
    assert.ok(valid(q, all));
    assert.ok(valid(q, all.toReversed()));
    for (const bad of [
      [],
      all.slice(1),
      [...all, 0],
      [...all.slice(1), count],
      [...all.slice(1), -1],
      [...all.slice(1), all[1]],
      all.map(String),
      [...all.slice(1), 0.5],
      "0",
      null,
    ])
      assert.equal(valid(q, bad), false, JSON.stringify(bad));
  }
});

test("nobody is right or wrong, and nothing gives points", () => {
  const q = favorites();
  assert.equal(isScored(q), false);
  assert.equal(awardsPoints(q), false);
  assert.equal(isLiveOnly(q), false);
  assert.equal(points(q, [0, 1, 2], 1), 0);
  assert.equal(points({ ...q, golden: true }, [0, 1, 2], 1), 0);
  assert.deepEqual(breakdown(q, [named("Ari", [2, 1, 0])], 3), {
    correct: 0,
    wrong: 0,
    skipped: 2,
  });
});

test("alone, an order of favorites earns nothing and keeps the streak", () => {
  const questions = [item(2), favorites(), item(2)];
  const answers = [[0], [2, 0, 1], [0]];
  assert.deepEqual(practiceFeedback(questions, answers, 1), { streak: 0 });
  assert.equal(practiceFeedback(questions, answers, 2).streak, 2);
  assert.equal(practiceScore(questions, answers), 2000);
});

const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const quizOf = (q: Question) => ({
  id: "a",
  title: "Favorites",
  theme: "#005050",
  music: false,
  questions: [q],
});

test("a quiz keeps two to six favorites with text or photos, and no key", () => {
  assert.deepEqual(blank("favorites").correct, []);
  const q: Question = {
    ...blank("favorites"),
    prompt: "Best snack?",
    options: [{ text: "Popcorn" }, { text: "", image }],
  };
  const saved = JSON.parse(JSON.stringify(quizOf(q)));
  assert.deepEqual(validate(saved), quizOf(q));
  const six = { ...q, options: Array(6).fill({ text: "Pizza", image }) };
  assert.deepEqual(validate(quizOf(six)).questions, [six]);
  assert.ok(
    !("golden" in validate(quizOf({ ...q, golden: true })).questions[0]),
  );
  for (const [patch, problem] of [
    [{ options: q.options.slice(1) }, /Enter 2–6 answers/],
    [{ options: [{ text: "Popcorn" }, { text: " " }] }, /Enter 2–6 answers/],
    [{ options: Array(7).fill({ text: "Pizza" }) }, /options/],
    [{ correct: [0, 1] }, /Check the correct answers/],
  ] as const)
    assert.throws(
      () => validate(quizOf({ ...q, ...patch } as Question)),
      problem,
    );
});

test("ordering, a poll and favorites can take over each other's options", () => {
  const options = [
    { text: "Popcorn", image },
    { text: "Crisps" },
    { text: "" },
  ];
  const start: Question = {
    ...blank("order"),
    prompt: "Best snack?",
    options,
    correct: [2, 0, 1],
  };
  const through = (...types: Kind[]) =>
    types.reduce((q, type) => changeQuestionType(q, type), start);
  assert.deepEqual(through("favorites"), {
    ...start,
    type: "favorites",
    correct: [],
  });
  assert.deepEqual(through("favorites", "poll", "favorites").options, options);
  // A right order cannot be guessed from a vote, so it starts as it is shown.
  assert.deepEqual(through("favorites", "order").correct, [0, 1, 2]);
  for (const type of ["single", "multi"] as const)
    assert.deepEqual(through("favorites", type).correct, []);
});

test("favorites are mixed for every game, and any order can come up", () => {
  const q = favorites();
  const seen = new Set<string>();
  for (let seed = 0; seed < 60; seed++) {
    let next = seed;
    const mixed = mixOrdering(q, (max) => (next = (next * 7 + 3) % 1009) % max);
    const texts = mixed.options.map(({ text }) => text);
    assert.deepEqual(mixed, {
      ...q,
      options: texts.map((text) => q.options.find((o) => o.text === text)!),
    });
    seen.add(texts.join());
  }
  // Unlike an ordering, there is no right order to stay away from.
  assert.equal(seen.size, 6);
  assert.deepEqual(q, favorites(), "the saved question stays");
});

test("an answer reads as an order, also in the report and the CSV file", () => {
  const q = { ...favorites(), image: undefined };
  q.options[1] = { text: "", image };
  assert.equal(answerText(q, [2, 1, 0]), "Option 2 → Picture B → Option 0");
  const results = [named("Ari", [2, 1, 0]), named("=Bo", [0, 2, 1])];
  const view = describeRound({ question: q, results, participants: 3 });
  assert.equal(view.summary, "2 votes · 1 skipped");
  assert.deepEqual(
    view.responses.map(({ text }) => text),
    [
      "Ari · Option 2 → Picture B → Option 0",
      "=Bo · Option 0 → Option 2 → Picture B",
    ],
  );
  assert.deepEqual(answersCsv([{ question: q, results }]).split("\r\n"), [
    "\uFEFFQuestion,Player,Answer,Points,Seconds",
    '"Pick one","Ari","Option 2 → Picture B → Option 0",,',
    `"Pick one","'=Bo","Option 0 → Option 2 → Picture B",,`,
    "",
  ]);
});

test("the report adds the order of the room, once there is a room", () => {
  const question = favorites(4);
  const read = (...orders: number[][]) => {
    const results = orders.map((order, i) => named("P" + i, order));
    const { label, answer } = describeRound({ question, results });
    return { label, answer };
  };
  assert.deepEqual(read([3, 1, 0, 2], [3, 0, 1, 2]), {
    label: "The room’s order",
    answer: "1. Option 3 · 2. Option 0 · 2. Option 1 · 4. Option 2",
  });
  // An assignment has one person, whose order is listed already.
  assert.equal(read([3, 1, 0, 2]).answer, undefined);
  assert.equal(read().answer, undefined);
});

test("the reveal names the favorite of the room, or a tie", () => {
  const q = favorites();
  const say = (...orders: number[][]) =>
    openHeadline(
      q,
      orders.map((order) => named("Ari", order)),
    );
  assert.equal(say(), "No votes this time");
  assert.equal(say([2, 0, 1]), "Option 2");
  // Two of five put option 1 first, and the others put it second.
  assert.equal(
    say([0, 1, 2], [0, 1, 2], [0, 1, 2], [1, 2, 0], [1, 2, 0]),
    "Option 1",
  );
  assert.equal(say([0, 1, 2], [1, 0, 2]), "It’s a tie!");
  q.options[2] = { text: "" };
  assert.equal(say([2, 0, 1]), "Votes are in!");
});

test("phones learn nobody else's order while the standings are secret", () => {
  const mine = named("Bo", [1, 0]);
  const others = [named("Ari", [1, 0]), named("Cleo", [0, 1])];
  const seen = ownResults([others[0], mine, others[1]], mine);
  assert.deepEqual(seen, [
    mine,
    { answer: [0, 1], points: 0 },
    { answer: [1, 0], points: 0 },
  ]);
  assert.deepEqual(
    combineOrders(2, seen),
    combineOrders(2, [mine, ...others]),
    "the order of the room is the same",
  );
  assert.deepEqual(withoutAnswer(favorites()), favorites());
});
