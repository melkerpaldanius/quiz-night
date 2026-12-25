import test from "node:test";
import assert from "node:assert/strict";
import { changeQuestionType } from "../src/draft.ts";
import { practiceFeedback, practiceScore } from "../src/practice.ts";
import { validate } from "../src/quiz.ts";
import { describeRound } from "../src/report.ts";
import { awardsPoints, points } from "../src/scoring.ts";
import { kinds, type Question } from "../src/types.ts";
import { popularHeadline, voteRule } from "../src/verdicts.ts";
import { item } from "./question.ts";

const golden = (q: Question): Question => ({ ...q, golden: true });
const popular = item(2, "popular", []);
const closest = { ...item(0, "number", "1665"), closest: true };

test("a golden question is worth twice as much, however fast the answer", () => {
  for (const left of [0, 0.25, 1]) {
    const plain = points(item(), [0], left);
    assert.equal(points(golden(item()), [0], left), 2 * plain);
    assert.equal(points(golden(item()), [1], left), 0);
  }
  assert.equal(points(golden(item()), [0], 0.0003), 1000);
});

test("practice counts a golden answer twice and a streak once", () => {
  const questions = [item(), golden(item()), item()];
  assert.equal(practiceScore(questions, [[0], [0], [0]]), 4000);
  assert.deepEqual(practiceFeedback(questions, [[0], [0]], 1), {
    earned: 2000,
    streak: 2,
  });
});

test("only a question that gives points stays golden", () => {
  const option = (text: string) => ({ text });
  const base = golden({
    type: "single",
    prompt: "Which one?",
    options: ["A", "B"].map(option),
    correct: [0],
    seconds: 20,
  });
  for (const type of kinds) {
    const changed = changeQuestionType(base, type);
    assert.equal(changed.golden, awardsPoints(changed) || undefined, type);
  }
  const quiz = (q: Question) => ({
    id: "a",
    title: "Gold",
    theme: "#005050",
    music: false,
    questions: [q],
  });
  assert.deepEqual(validate(quiz(base)).questions, [base]);
  const poll = { ...base, type: "poll" as const, correct: [] };
  assert.ok(!("golden" in validate(quiz(poll)).questions[0]));
  assert.ok(
    !("golden" in validate(quiz({ ...base, golden: false })).questions[0]),
  );
});

test("the screens tell what is at stake before anyone votes", () => {
  assert.deepEqual(voteRule(golden(item())), {
    name: "Golden question",
    rule: "Worth twice as much",
  });
  assert.deepEqual(voteRule(golden(popular)), {
    name: "Golden popular vote",
    rule: "Most votes wins 2,000 points",
  });
  assert.deepEqual(voteRule(golden(closest)), {
    name: "Golden question, closest wins",
    rule: "The nearest guess wins 2,000 points",
  });
  const won = golden({ ...popular, correct: [1] });
  assert.equal(popularHeadline(won).kicker, "Most votes · 2,000 points");
});

test("a report marks a golden question and shows the points that were given", () => {
  const view = describeRound({
    question: golden(item(2)),
    results: [{ name: "Ari", answer: [0], points: 1800 }],
    participants: 1,
  });
  assert.equal(
    view.summary,
    "Golden question · 1 vote · 1 correct · 0 wrong · 0 skipped",
  );
  assert.equal(view.responses[0].text, "Ari · Option 0 · 1800 pts");
});
