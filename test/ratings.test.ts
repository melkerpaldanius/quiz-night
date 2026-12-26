import test from "node:test";
import assert from "node:assert/strict";
import { answerText, withoutAnswer } from "../src/answers.ts";
import { averageTexts } from "../src/averages.ts";
import { changeQuestionType } from "../src/draft.ts";
import { mixAnswers, mixOrdering } from "../src/mix.ts";
import { practiceFeedback, practiceScore } from "../src/practice.ts";
import { blank, kindNames, validate } from "../src/quiz.ts";
import { combineRatings, rate, topRated } from "../src/ratings.ts";
import { describeRound } from "../src/report.ts";
import {
  awardsPoints,
  breakdown,
  isLiveOnly,
  isNameless,
  isScored,
  points,
  valid,
} from "../src/scoring.ts";
import { ownResults } from "../src/secrecy.ts";
import { answersCsv } from "../src/standings.ts";
import type { Kind, Question } from "../src/types.ts";
import { openHeadline } from "../src/verdicts.ts";
import { eachOnce } from "../src/words.ts";
import { item } from "./question.ts";

const courses = ["Starter", "Main course", "Dessert"];
const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const dinner = (texts = courses): Question => ({
  ...blank("ratings"),
  prompt: "How was the dinner?",
  options: texts.map((text) => ({ text })),
});
const votes = (...lists: number[][]) => lists.map((answer) => ({ answer }));
const named = (name: string, answer: number[]) => ({ name, answer, points: 0 });

test("a vote has 1 to 5 for each thing, or 0 for one that was left out", () => {
  for (const count of [2, 3, 6]) {
    const q = item(count, "ratings", []);
    const all = (mark: unknown) => Array(count).fill(mark);
    for (const mark of [1, 2, 3, 4, 5]) assert.ok(valid(q, all(mark)));
    // One rating is enough, also when it is only for the last thing.
    assert.ok(valid(q, [...all(0).slice(1), 1]));
    assert.ok(valid(q, [5, ...all(0).slice(1)]));
    for (const bad of [
      [],
      all(0),
      all(3).slice(1),
      [...all(3), 3],
      [...all(3).slice(1), 6],
      [...all(3).slice(1), -1],
      [...all(3).slice(1), 2.5],
      [...all(3).slice(1), null],
      [...all(3).slice(1), "3"],
      [...all(3).slice(1), [3]],
      all("3"),
      all(true),
      "3".repeat(count),
      3,
      null,
      undefined,
      { length: count },
    ])
      assert.equal(valid(q, bad), false, JSON.stringify(bad));
  }
});

test("a tap rates a thing, another number replaces it and the same one takes it away", () => {
  const start = [0, 0, 0];
  const first = rate(start, 1, 4);
  assert.deepEqual(first, [0, 4, 0]);
  assert.deepEqual(rate(first, 1, 2), [0, 2, 0]);
  assert.deepEqual(rate(first, 1, 4), [0, 0, 0]);
  // The same number elsewhere has nothing to do with it.
  assert.deepEqual(rate(first, 2, 4), [0, 4, 4]);
  assert.deepEqual(start, [0, 0, 0], "the list before the tap stays");
});

test("the best average comes first, whatever the order of the host", () => {
  assert.deepEqual(combineRatings(3, votes([2, 5, 3], [3, 4, 4])), [
    { index: 1, average: 4.5, votes: 2 },
    { index: 2, average: 3.5, votes: 2 },
    { index: 0, average: 2.5, votes: 2 },
  ]);
});

test("something left out has fewer votes and is not rated 0", () => {
  // The dessert has one 4. As a 0 and a 4 it would come last.
  assert.deepEqual(combineRatings(3, votes([3, 2, 0], [3, 3, 4])), [
    { index: 2, average: 4, votes: 1 },
    { index: 0, average: 3, votes: 2 },
    { index: 1, average: 2.5, votes: 2 },
  ]);
});

test("equal averages keep the order of the host, also with different numbers of votes", () => {
  const order = (...lists: number[][]) =>
    combineRatings(lists[0].length, votes(...lists)).map(({ index }) => index);
  assert.deepEqual(order([4, 4, 4]), [0, 1, 2]);
  // 10 / 3 and 20 / 6 are the same.
  const six = [3, 3, 4, 3, 3, 4].map((mark, i) => [i < 3 ? mark : 0, mark, 5]);
  assert.deepEqual(order(...six), [2, 0, 1]);
  assert.deepEqual(order([2, 4, 2, 4]), [1, 3, 0, 2]);
});

test("things that nobody rated come last, in the order of the host", () => {
  assert.deepEqual(combineRatings(4, votes([0, 1, 0, 2], [0, 1, 0, 0])), [
    { index: 3, average: 2, votes: 1 },
    { index: 1, average: 1, votes: 2 },
    { index: 0, average: 0, votes: 0 },
    { index: 2, average: 0, votes: 0 },
  ]);
  assert.deepEqual(
    combineRatings(2, []).map(({ votes }) => votes),
    [0, 0],
  );
});

// Ratings that look random and are the same in every run.
function crowd(size: number, count: number) {
  let seed = size * 31 + count;
  const next = (max: number) =>
    (seed = (seed * 1103515245 + 12345) % 2147483648) % max;
  return Array.from({ length: size }, () => {
    const marks = Array.from({ length: count }, () => next(6));
    return marks.some(Boolean) ? marks : marks.with(0, 1);
  });
}

test("in rooms from 1 to 100 every rating counts once, whoever votes first", () => {
  for (let size = 1; size <= 100; size++) {
    const count = 2 + (size % 5);
    const lists = crowd(size, count);
    const combined = combineRatings(count, votes(...lists));
    assert.deepEqual(
      combined.map(({ index }) => index).sort(),
      Array.from({ length: count }, (_, i) => i),
    );
    combined.forEach(({ index, average, votes }, i) => {
      const where = `thing ${index} in a room of ${size}`;
      const given = lists.map((list) => list[index]).filter((mark) => mark > 0);
      const sum = given.reduce((a, b) => a + b, 0);
      assert.equal(votes, given.length, where);
      assert.equal(average, given.length ? sum / given.length : 0, where);
      const next = combined[i + 1];
      assert.ok(
        !next ||
          average > next.average ||
          (average === next.average && index < next.index),
        where,
      );
    });
    const late = [...lists.slice(size >> 1), ...lists.slice(0, size >> 1)];
    for (const other of [lists.toReversed(), late])
      assert.deepEqual(combineRatings(count, votes(...other)), combined);
  }
});

test("averages have one decimal unless that hides a difference", () => {
  const texts = (...averages: number[]) =>
    averageTexts(averages.map((average) => ({ average })));
  assert.deepEqual(texts(), []);
  assert.deepEqual(texts(4), ["4.0"]);
  assert.deepEqual(texts(4.5, 4.5, 3), ["4.5", "4.5", "3.0"]);
  assert.deepEqual(texts(4.51, 4.49, 3), ["4.51", "4.49", "3.00"]);
  assert.deepEqual(texts(10 / 3, 20 / 6), ["3.3", "3.3"]);
});

test("the highest average leads, alone or shared, and nobody leads without votes", () => {
  assert.deepEqual(topRated(3, votes([2, 5, 3], [3, 4, 4])), [1]);
  assert.deepEqual(topRated(3, votes([5, 0, 5], [0, 4, 5])), [0, 2]);
  assert.deepEqual(topRated(3, []), []);
});

test("nobody is right or wrong, nothing gives points and the names stay", () => {
  const q = dinner();
  assert.equal(isScored(q), false);
  assert.equal(awardsPoints(q), false);
  assert.equal(isLiveOnly(q), false);
  assert.equal(isNameless(q), false);
  assert.equal(points({ ...q, golden: true }, [5, 5, 5], 1), 0);
  assert.deepEqual(breakdown(q, [named("Ari", [0, 0, 1])], 3), {
    correct: 0,
    wrong: 0,
    skipped: 2,
  });
});

test("alone, ratings earn nothing and keep the streak", () => {
  const questions = [item(2), dinner(), item(2)];
  const answers = [[0], [0, 1, 0], [0]];
  assert.deepEqual(practiceFeedback(questions, answers, 1), { streak: 0 });
  assert.equal(practiceFeedback(questions, answers, 2).streak, 2);
  assert.equal(practiceScore(questions, answers), 2000);
});

const quizOf = (q: Question) => ({
  id: "a",
  title: "Dinner",
  theme: "#005050",
  music: false,
  questions: [q],
});

test("a quiz keeps two to six things with text or photos, and no key", () => {
  assert.equal(kindNames.ratings, "Rate several things");
  assert.deepEqual(blank("ratings"), {
    type: "ratings",
    prompt: "",
    options: [{ text: "" }, { text: "" }],
    seconds: 20,
    correct: [],
  });
  const q = { ...dinner(), options: [{ text: "Soup" }, { text: "", image }] };
  const saved = JSON.parse(JSON.stringify(quizOf(q)));
  assert.deepEqual(validate(saved), quizOf(q));
  assert.deepEqual(validate(saved, { fromFile: true }), quizOf(q));
  const six = { ...q, options: Array(6).fill({ text: "Soup", image }) };
  assert.deepEqual(validate(quizOf(six)).questions, [six]);
  // Settings of other types.
  const extra = { golden: true, words: 3, named: true, closest: true };
  assert.deepEqual(validate(quizOf({ ...q, ...extra })).questions, [q]);
  for (const [patch, problem] of [
    [{ options: q.options.slice(1) }, /Enter 2–6 answers/],
    [{ options: [{ text: "Soup" }, { text: " " }] }, /Enter 2–6 answers/],
    [{ options: Array(7).fill({ text: "Soup" }) }, /options/],
    [{ correct: [5, 0] }, /Check the correct answers/],
  ] as const)
    assert.throws(
      () => validate(quizOf({ ...q, ...patch } as Question)),
      problem,
    );
});

test("a poll, favorites and things to rate can take over each other's options", () => {
  const options = [{ text: "Soup", image }, { text: "Fish" }, { text: "" }];
  const start: Question = { ...blank("poll"), prompt: "Dinner?", options };
  const through = (...types: Kind[]) =>
    types.reduce((q, type) => changeQuestionType(q, type), start);
  assert.deepEqual(through("ratings"), { ...start, type: "ratings" });
  assert.deepEqual(through("ratings", "favorites", "ratings"), {
    ...start,
    type: "ratings",
  });
  assert.deepEqual(through("ratings", "single").correct, []);
  assert.deepEqual(through("rating", "ratings").options, [
    { text: "" },
    { text: "" },
  ]);
});

test("the things keep the order of the host, unless a game mixes its answers", () => {
  const q = dinner();
  assert.equal(
    mixOrdering(q, () => 0),
    q,
  );
  // Always draws the first, which moves everything.
  const mixed = mixAnswers(q, () => 0);
  assert.notDeepEqual(mixed.options, q.options);
  assert.deepEqual(
    mixed.options.map(({ text }) => text).toSorted(),
    courses.toSorted(),
  );
  // A rating belongs to what its player saw.
  const [first] = combineRatings(3, votes([1, 5, 1]));
  assert.equal(mixed.options[first.index], mixed.options[1]);
  assert.deepEqual(mixed.correct, []);
});

test("an answer names what was rated, also in the report and the CSV file", () => {
  const q = dinner();
  q.options[1] = { text: "", image } as never;
  assert.equal(
    answerText(q, [4, 5, 2]),
    "Starter: 4, Picture B: 5, Dessert: 2",
  );
  assert.equal(answerText(q, [0, 0, 5]), "Dessert: 5");
  assert.equal(answerText(q, []), "", "there is no key to name");
  const results = [named("Ari", [4, 5, 0]), named("=Bo", [5, 0, 1])];
  const view = describeRound({ question: q, results, participants: 3 });
  assert.equal(view.summary, "2 votes · 1 skipped");
  assert.deepEqual(
    view.responses.map(({ text }) => text),
    ["Ari · Starter: 4, Picture B: 5", "=Bo · Starter: 5, Dessert: 1"],
  );
  assert.deepEqual(answersCsv([{ question: q, results }]).split("\r\n"), [
    "\uFEFFQuestion,Player,Answer,Points,Seconds",
    '"How was the dinner?","Ari","Starter: 4, Picture B: 5",,',
    `"How was the dinner?","'=Bo","Starter: 5, Dessert: 1",,`,
    "",
  ]);
});

test("the report adds the averages of the room, once there is a room", () => {
  const read = (question: Question, ...lists: number[][]) => {
    const results = lists.map((list, i) => named("P" + i, list));
    const { label, answer } = describeRound({ question, results });
    return { label, answer };
  };
  const four = dinner([...courses, "Cheese"]);
  assert.deepEqual(read(four, [3, 4, 5, 0], [4, 4, 0, 0]), {
    label: "The room’s averages",
    answer:
      "Dessert 5.0 (1 vote) · Main course 4.0 · Starter 3.5 · Cheese (no votes)",
  });
  assert.equal(
    read(dinner(["A", "B"]), [5, 1], [5, 1], [0, 2]).answer,
    "A 5.0 (2 votes) · B 1.3",
  );
  // An assignment has one person, whose ratings are listed already.
  assert.equal(read(four, [3, 4, 5, 0]).answer, undefined);
  assert.equal(read(four).answer, undefined);
});

test("the reveal names what the room rates best, or a tie", () => {
  const say = (q: Question, ...lists: number[][]) =>
    openHeadline(
      q,
      lists.map((list) => named("Ari", list)),
    );
  assert.equal(say(dinner()), "No votes this time");
  // The first number is a rating and not the place of an answer.
  assert.equal(say(dinner(), [1, 0, 5], [1, 3, 4]), "Dessert");
  assert.equal(say(dinner(), [2, 5, 5]), "It’s a tie!");
  assert.equal(say(dinner(["A", ""]), [1, 5]), "Votes are in!");
  assert.equal(say(dinner(["A", "x".repeat(38)]), [1, 5]), "Votes are in!");
});

test("equal ratings survive the way to the room, and phones learn no names", () => {
  // Only words that are the same count once.
  assert.deepEqual(eachOnce([5, 5, 0]), [5, 5, 0]);
  const mine = named("Bo", [5, 5, 0]);
  const others = [named("Ari", [1, 0, 1]), named("Cleo", [0, 2, 2])];
  const seen = ownResults([others[0], mine, others[1]], mine);
  assert.deepEqual(seen, [
    mine,
    { answer: [0, 2, 2], points: 0 },
    { answer: [1, 0, 1], points: 0 },
  ]);
  assert.deepEqual(
    combineRatings(3, seen),
    combineRatings(3, [mine, ...others]),
    "the averages are the same",
  );
  assert.deepEqual(withoutAnswer(dinner()), dinner());
});
