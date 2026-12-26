import assert from "node:assert/strict";
import test from "node:test";
import { describeRound } from "../src/report.ts";
import { answersCsv } from "../src/standings.ts";
import { item } from "./question.ts";

const question = item(2);
const correct = { name: "Rae", answer: [0], points: 920, elapsedMs: 1240 };

test("reports distinguish missed votes from wrong answers and mark every fastest tie", () => {
  const view = describeRound({
    question,
    participants: 5,
    results: [
      { name: "Jo", answer: [1], points: 0, elapsedMs: 0 },
      correct,
      { ...correct, name: "Ali" },
      { ...correct, name: "Sam", elapsedMs: 1241 },
    ],
  });
  assert.equal(view.summary, "4 votes · 3 correct · 1 wrong · 1 skipped");
  assert.equal(view.answer, "Option 0");
  assert.deepEqual(view.responses, [
    { text: "Jo · Option 1 · 0 pts · 0.00 s", fastest: false },
    { text: "Rae · Option 0 · 920 pts · 1.24 s", fastest: true },
    { text: "Ali · Option 0 · 920 pts · 1.24 s", fastest: true },
    { text: "Sam · Option 0 · 920 pts · 1.241 s", fastest: false },
  ]);
});

test("legacy rounds omit unknown attendance and cannot award a partial fastest time", () => {
  const view = describeRound({
    question,
    results: [correct, { answer: [0], points: 700 }],
  });
  assert.equal(view.summary, "2 votes · 2 correct · 0 wrong");
  assert.deepEqual(view.responses, [
    { text: "Rae · Option 0 · 920 pts · 1.24 s", fastest: false },
    { text: "Anonymous · Option 0 · 700 pts", fastest: false },
  ]);
});

test("anonymous report rows never expose stored names, scores, keys or times", () => {
  const view = describeRound({
    question: item(2, "anonymous", []),
    results: [correct],
    participants: 1,
  });
  assert.equal(view.summary, "1 vote · 0 skipped");
  assert.equal(view.answer, undefined);
  assert.deepEqual(view.responses, [
    { text: "Anonymous · Option 0", fastest: false },
  ]);
});

test("unscored rounds retain named responses and count skips even with no votes", () => {
  const poll = item(2, "poll", []);
  const empty = describeRound({ question: poll, results: [], participants: 3 });
  assert.equal(empty.summary, "0 votes · 3 skipped");
  assert.deepEqual(empty.responses, []);
  const view = describeRound({ question: poll, results: [correct] });
  assert.deepEqual(view.responses, [
    { text: "Rae · Option 0", fastest: false },
  ]);
});

test("a popular vote lists its winners and points without times or a right answer", () => {
  const view = describeRound({
    question: item(3, "popular", [0, 2]),
    results: [
      { name: "Rae", answer: [0], points: 1000 },
      { name: "Jo", answer: [1], points: 0 },
      { name: "Ali", answer: [2], points: 1000 },
    ],
    participants: 4,
  });
  assert.equal(view.summary, "3 votes · 1 skipped");
  assert.equal(view.label, "Most votes");
  assert.equal(view.answer, "Option 0 + Option 2");
  assert.deepEqual(view.responses, [
    { text: "Rae · Option 0 · 1000 pts", fastest: false },
    { text: "Jo · Option 1 · 0 pts", fastest: false },
    { text: "Ali · Option 2 · 1000 pts", fastest: false },
  ]);
  const empty = describeRound({
    question: item(3, "popular", []),
    results: [],
    participants: 2,
  });
  assert.equal(empty.summary, "0 votes · 2 skipped");
  assert.equal(empty.answer, undefined);
  assert.equal(
    describeRound({ question: item(2), results: [] }).label,
    "Answer",
  );
});

test("the report marks hidden words without losing them", () => {
  const round = {
    question: item(0, "cloud", ""),
    results: [{ name: "Ari", answer: "mint", points: 0, hidden: true }],
  };
  assert.equal(describeRound(round).responses[0].text, "Ari · mint (hidden)");
});

test("the report identifies a question skipped by the host", () => {
  const view = describeRound({ question, results: [], skipped: true });
  assert.equal(view.summary, "Skipped by host");
  assert.equal(view.answer, undefined);
  assert.deepEqual(view.responses, []);
});

test("a report shows every open answer, with names only when they were shown", () => {
  const results = [
    { name: "Ari", answer: "A knife", points: 0 },
    { name: "Bo", answer: "x".repeat(180), points: 0, hidden: true },
  ];
  const round = (named?: boolean) => ({
    question: { ...item(0, "open", []), named },
    results,
    participants: 3,
  });
  const { summary, answer, responses } = describeRound(round(true));
  assert.equal(summary, "2 votes · 1 skipped");
  assert.equal(answer, undefined);
  assert.deepEqual(
    responses.map(({ text }) => text),
    ["Ari · A knife", `Bo · ${"x".repeat(180)} (hidden)`],
  );
  const secret = describeRound(round()).responses.map(({ text }) => text);
  assert.equal(secret[0], "Anonymous · A knife");
  assert.doesNotMatch(secret.join(), /Ari|Bo/);
  assert.match(answersCsv([round(true)]), /"Ari","A knife"/);
  assert.doesNotMatch(answersCsv([round()]), /Ari|Bo/);
});
