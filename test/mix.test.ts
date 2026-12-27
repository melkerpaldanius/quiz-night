import test from "node:test";
import assert from "node:assert/strict";
import { answerText } from "../src/answers.ts";
import {
  mixAnswers,
  mixOrdering,
  mixOrderings,
  mixQuiz,
  shuffle,
} from "../src/mix.ts";
import { points } from "../src/scoring.ts";
import { kinds, type Kind, type Question } from "../src/types.ts";
import { item } from "./question.ts";

// Every number that a random source could give, one after the other.
function* sources() {
  for (let seed = 0; seed < 60; seed++) {
    let next = seed;
    yield (max: number) => (next = (next * 7 + 3) % 1009) % max;
  }
}
// The first and the last number that each draw allows.
const extremes = [() => 0, (max: number) => max - 1];
const ordering = (count: number, correct = [...Array(count).keys()]) =>
  item(count, "order", correct);
const texts = (q: Question) => q.options.map(({ text }) => text);

test("a shuffle makes every order equally likely", () => {
  const times: Record<string, number> = {};
  // Every series of three draws from up to three numbers, each equally often.
  for (let series = 0; series < 6 ** 3; series++) {
    let left = series;
    const random = (max: number) => {
      const draw = left % max;
      left = Math.floor(left / max);
      return draw;
    };
    const order = shuffle(["a", "b", "c"], random).join("");
    times[order] = (times[order] ?? 0) + 1;
  }
  const each = 6 ** 3 / 6;
  assert.deepEqual(times, {
    abc: each,
    acb: each,
    bac: each,
    bca: each,
    cab: each,
    cba: each,
  });
});

test("an ordering question never shows the right order, whatever the chance", () => {
  for (const count of [2, 3, 4]) {
    const seen = new Set<string>();
    for (const random of [...extremes, ...sources()]) {
      const q = ordering(count);
      const mixed = mixOrdering(q, random);
      const shown = [...Array(count).keys()];
      assert.notDeepEqual(mixed.correct, shown);
      assert.equal(points(mixed, shown, 1), 0);
      assert.equal(points(mixed, mixed.correct, 1), 1000);
      assert.equal(answerText(mixed, mixed.correct), answerText(q, q.correct));
      assert.deepEqual(texts(mixed).sort(), texts(q));
      seen.add(texts(mixed).join());
    }
    // Every wrong order can come up: 1, 5 or 23 of them.
    assert.equal(seen.size, [1, 5, 23][count - 2]);
  }
  for (const random of [...extremes, ...sources()]) {
    const mixed = mixOrdering(ordering(6), random);
    assert.notDeepEqual(mixed.correct, [0, 1, 2, 3, 4, 5]);
    assert.equal(points(mixed, mixed.correct, 1), 1000);
  }
});

test("a key that the host set to another order is respected too", () => {
  const q = ordering(3, [2, 0, 1]);
  for (const random of [...extremes, ...sources()]) {
    const mixed = mixOrdering(q, random);
    assert.equal(answerText(mixed, mixed.correct), answerText(q, q.correct));
    assert.notDeepEqual(mixed.correct, [0, 1, 2]);
  }
  assert.deepEqual(q, ordering(3, [2, 0, 1]), "the saved question stays");
});

test("only orderings and favorites are mixed without being asked", () => {
  const mixed = ["order", "favorites"];
  for (const type of kinds.filter((kind) => !mixed.includes(kind)))
    for (const random of extremes)
      assert.deepEqual(mixOrdering(item(4, type), random), item(4, type), type);
});

const keys: Partial<Record<Kind, Question["correct"]>> = {
  single: [1],
  multi: [0, 2],
  picture: [2],
  boolean: [1],
  order: [0, 1, 2],
  text: "Yes",
  number: "7",
};
const typed = ["text", "number", "rating", "cloud", "open"];

test("answers move together with their photos and the key, for every type", () => {
  for (const type of kinds) {
    const count = typed.includes(type) ? 0 : type === "boolean" ? 2 : 3;
    const q = item(count, type, keys[type] ?? []);
    const orders = new Set<string>();
    for (const random of [...extremes, ...sources()]) {
      const mixed = mixAnswers(q, random);
      orders.add(texts(mixed).join());
      assert.deepEqual(
        mixed.options.toSorted((a, b) => a.text.localeCompare(b.text)),
        q.options,
        type,
      );
      if (typeof q.correct === "string") assert.equal(mixed.correct, q.correct);
      else
        assert.deepEqual(
          (mixed.correct as number[]).map((i) => texts(mixed)[i]).sort(),
          q.correct.map((i) => texts(q)[i]).sort(),
          type,
        );
      if (type === "multi")
        assert.deepEqual(mixed.correct, [...mixed.correct].sort());
    }
    const expected = type === "order" ? 5 : type === "boolean" ? 1 : 6;
    assert.equal(orders.size, count ? expected : 1, type);
  }
});

test("a mixed quiz keeps its settings and the same questions, each with its photo and meme", () => {
  const questions = kinds.map((type, i) => ({
    ...item(typed.includes(type) ? 0 : 2, type, keys[type] ?? []),
    prompt: "Question " + i,
    image: "/images/" + type,
    meme: { image: "/meme/" + i, text: type, motion: "pop" as const },
  }));
  const quiz = {
    id: "a",
    title: "Mix",
    theme: "#005050",
    music: false,
    secret: true,
    samePoints: true,
    questions,
  };
  const before = structuredClone(quiz);
  const orders = new Set<string>();
  for (const random of [...extremes, ...sources()]) {
    const mixed = mixQuiz(quiz, random);
    assert.deepEqual({ ...mixed, questions }, quiz);
    orders.add(mixed.questions.map(({ prompt }) => prompt).join());
    assert.equal(mixed.questions.length, questions.length);
    for (const q of questions) {
      const same = mixed.questions.find(({ prompt }) => prompt === q.prompt)!;
      assert.equal(same.type, q.type);
      assert.equal(same.image, q.image);
      assert.deepEqual(same.meme, q.meme);
    }
  }
  assert.ok(orders.size > 30);
  assert.deepEqual(quiz, before, "the saved quiz is never changed");
});

test("an ordinary game mixes only its ordering questions and keeps the rest", () => {
  const questions = [item(3), ordering(3), item(0, "text", "Yes")];
  const quiz = {
    id: "a",
    title: "Plain",
    theme: "#005050",
    music: true,
    questions,
  };
  const { questions: mixed, ...rest } = mixOrderings(quiz);
  assert.deepEqual(rest, {
    id: "a",
    title: "Plain",
    theme: "#005050",
    music: true,
  });
  assert.deepEqual([mixed[0], mixed[2]], [questions[0], questions[2]]);
  assert.notDeepEqual(mixed[1].correct, [0, 1, 2]);
  assert.deepEqual(texts(mixed[1]).sort(), texts(questions[1]));
});
