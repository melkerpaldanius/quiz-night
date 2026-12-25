import test from "node:test";
import assert from "node:assert/strict";
import { nearest, offBy } from "../src/closest.ts";
import { changeQuestionType, firstDraftIssue } from "../src/draft.ts";
import { practiceFeedback, practiceScore } from "../src/practice.ts";
import { validate } from "../src/quiz.ts";
import { describeRound } from "../src/report.ts";
import {
  awardsPoints,
  isLiveOnly,
  isScored,
  points,
  valid,
} from "../src/scoring.ts";
import type { Question, Quiz } from "../src/types.ts";
import { closestVerdict, playerVerdict, voteRule } from "../src/verdicts.ts";

const steps = (patch: Partial<Question> = {}): Question => ({
  type: "number",
  prompt: "How many steps are there in the Eiffel Tower?",
  options: [],
  correct: "1665",
  closest: true,
  seconds: 20,
  ...patch,
});
const quiz = (...questions: Question[]): Quiz => ({
  id: "a",
  title: "Closest",
  theme: "#005050",
  music: false,
  questions,
});

test("the nearest guess wins, above or below the answer", () => {
  for (const [key, guesses, winners] of [
    ["1665", ["1000", "1700", "1600"], ["1700"]],
    ["1665", ["1660", "1670", "1600"], ["1660", "1670"]],
    [
      "1665",
      ["1665", "1665.0", "1.665e3", "1666"],
      ["1665", "1665.0", "1.665e3"],
    ],
    ["-5", ["-7", "0", "5"], ["-7"]],
    ["-5", ["-6", "-4", "4"], ["-6", "-4"]],
    ["0.3", ["0.1", "0.5", "0.51"], ["0.1", "0.5"]],
    ["0", ["-0", "1e-100"], ["-0"]],
    ["7", ["999999"], ["999999"]],
    ["7", [], []],
  ] as [string, string[], string[]][])
    assert.deepEqual(nearest(key, guesses), winners, key + ": " + guesses);
});

test("guesses are compared exactly, also beyond what a float can tell apart", () => {
  assert.deepEqual(
    nearest("9007199254740993", ["9007199254740992", "9007199254740995"]),
    ["9007199254740992"],
  );
  assert.deepEqual(nearest("0.1", ["0.10000000000000001", "0.1"]), ["0.1"]);
  assert.deepEqual(nearest("1e100", ["1e99", "0"]), ["1e99"]);
});

test("how far off reads as an ordinary number", () => {
  for (const [key, guess, off] of [
    ["1665", "1600", "65"],
    ["1665", "1665.0", "0"],
    ["-3.5", "2", "5.5"],
    ["0.3", "0.1", "0.2"],
    ["1", "1.050", "0.05"],
    ["10", "110", "100"],
    ["0", "1e100", "1.00e+100"],
    ["0", "1e-100", "1.00e-100"],
  ])
    assert.equal(offBy(key, guess), off, key + " and " + guess);
});

test("a number with an absurd exponent is refused at once instead of compared", () => {
  const q = steps();
  for (const answer of ["1e999999", "-1e101", "1e-101", "1e" + "9".repeat(170)])
    assert.equal(valid(q, answer), false, answer);
  for (const answer of ["1e100", "1e-100", "-3.5", "+7", ".5"])
    assert.equal(valid(q, answer), true, answer);
  // An exact number is as before.
  assert.equal(valid(steps({ closest: undefined }), "1e999999"), true);
  assert.throws(() => validate(quiz(steps({ correct: "1e999999" }))));
  assert.equal(
    firstDraftIssue(quiz(steps({ correct: "1e999999" })))?.field,
    "correct",
  );
});

test("closest wins awards points, is settled live and keeps its key", () => {
  const q = steps();
  assert.equal(isScored(q), false);
  assert.equal(awardsPoints(q), true);
  assert.equal(isLiveOnly(q), true);
  assert.equal(points(q, "1665", 1), 0);
  assert.deepEqual(validate(quiz(q)).questions, [q]);
  const exact = steps({ closest: undefined });
  delete exact.closest;
  assert.equal(isScored(exact), true);
  assert.equal(isLiveOnly(exact), false);
  assert.equal(points(exact, "1665", 1), 1000);
  assert.deepEqual(validate(quiz(steps({ closest: false }))).questions, [
    exact,
  ]);
});

test("alone there is nobody to be closer than, so practice shows only the answer", () => {
  const exact = steps({ closest: undefined });
  const questions = [exact, steps(), exact];
  const answers = ["1665", "1665", "1665"];
  assert.deepEqual(practiceFeedback(questions, answers, 1), { streak: 0 });
  assert.equal(practiceFeedback(questions, answers, 2).streak, 2);
  assert.equal(practiceScore(questions, answers), 2000);
});

test("the choice belongs to numbers and leaves with the question type", () => {
  for (const type of ["text", "single", "rating"] as const)
    assert.ok(!("closest" in changeQuestionType(steps(), type)), type);
  const text = steps({ type: "text" });
  assert.ok(!("closest" in validate(quiz(text)).questions[0]));
});

const votes = (...guesses: [string, string, number][]) =>
  guesses.map(([name, answer, points]) => ({ name, answer, points }));

test("the shared screen names the winner and the distance", () => {
  const q = steps();
  const line = (...guesses: Parameters<typeof votes>) =>
    closestVerdict(q, votes(...guesses));
  assert.equal(
    line(["Ari", "1700", 1000], ["Bo", "1", 0]),
    "Ari was closest · 35 off",
  );
  assert.equal(line(["Ari", "1665", 1000]), "Ari was spot on!");
  assert.equal(
    line(["Ari", "1660", 1000], ["Bo", "1670", 1000]),
    "Ari and Bo were closest · 5 off",
  );
  assert.equal(
    line(["Ari", "1665", 1000], ["Bo", "1665", 1000], ["Cy", "1665", 1000]),
    "3 players were spot on!",
  );
  assert.equal(line(), "No guesses this time");
});

test("a phone says how far off its player was", () => {
  const s = { index: 0, total: 2 } as Parameters<typeof playerVerdict>[0];
  const [won, lost] = votes(["Ari", "1700", 1000], ["Bo", "1", 0]);
  assert.deepEqual(playerVerdict(s, steps(), won), {
    kicker: "35 off",
    title: "Closest!",
  });
  assert.deepEqual(playerVerdict(s, steps(), lost), {
    kicker: "1664 off",
    title: "Not closest",
  });
  assert.equal(
    playerVerdict(s, steps(), { ...won, answer: "1665" }).kicker,
    "Spot on!",
  );
  assert.equal(playerVerdict(s, steps()).title, "No guess");
});

test("the rule is told before anyone votes, and only where there is one", () => {
  assert.deepEqual(voteRule(steps()), {
    name: "Closest wins",
    rule: "The nearest guess wins 1,000 points",
  });
  assert.equal(voteRule(steps({ closest: undefined })), undefined);
  assert.equal(voteRule(steps({ type: "popular" }))?.name, "Popular vote");
});

test("a report shows the answer, every guess and who got the points", () => {
  const view = describeRound({
    question: steps(),
    results: votes(["Ari", "1700", 1000], ["Bo", "1", 0]),
    participants: 3,
  });
  assert.equal(view.summary, "2 votes · 1 skipped");
  assert.equal(view.answer, "1665");
  assert.deepEqual(
    view.responses.map(({ text }) => text),
    ["Ari · 1700 · 1000 pts", "Bo · 1 · 0 pts"],
  );
});
