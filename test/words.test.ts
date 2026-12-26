import test from "node:test";
import assert from "node:assert/strict";
import { answerText, reportedAnswer, withoutAnswer } from "../src/answers.ts";
import { changeQuestionType, changeTypeAgain } from "../src/draft.ts";
import { mixQuiz } from "../src/mix.ts";
import { practiceFeedback, practiceScore } from "../src/practice.ts";
import { blank, validate } from "../src/quiz.ts";
import { describeRound } from "../src/report.ts";
import { breakdown, points, valid, wordCounts } from "../src/scoring.ts";
import { answersCsv } from "../src/standings.ts";
import type { Answer, Question, Quiz, Result } from "../src/types.ts";
import { openHeadline } from "../src/verdicts.ts";
import {
  cloudTask,
  eachOnce,
  hasWord,
  hideWord,
  shownResult,
  wordLimit,
  wordsLeft,
  wordsOf,
} from "../src/words.ts";
import { item } from "./question.ts";

// A cloud that takes up to this many words from each player.
const cloud = (words?: number): Question => ({
  ...blank("cloud"),
  prompt: "How was your year?",
  ...(words !== undefined && { words }),
});
const quizOf = (...questions: Question[]): Quiz => ({
  id: "a",
  title: "Clouds",
  theme: "#005050",
  music: false,
  questions,
});
const from = (name: string, answer: Answer, more: Partial<Result> = {}) => ({
  name,
  answer,
  points: 0,
  ...more,
});

test("a cloud takes one word from each player unless the host chose more", () => {
  assert.equal(wordLimit(cloud()), 1);
  assert.equal(wordLimit(cloud(2)), 2);
  assert.equal(wordLimit(cloud(3)), 3);
  assert.equal(wordLimit({ ...item(0, "text", "Blue"), words: 3 }), 1);
});

test("a player sends at least one word and no more than the cloud allows", () => {
  for (const [words, answer, ok] of [
    [undefined, "Mint", true],
    [undefined, ["Mint"], false],
    [undefined, ["Mint", "Tea"], false],
    [2, "Mint", true],
    [2, ["Mint"], true],
    [2, ["Mint", "Tea"], true],
    [2, ["Mint", "Tea", "Ice"], false],
    [2, ["Mint", "mint", "MINT"], false],
    [3, ["Mint", "Tea", "Ice"], true],
    [3, ["Mint", "Tea", "Ice", "Lime"], false],
    [3, [], false],
    [3, [""], false],
    [3, ["Mint", " "], false],
    [3, ["Mint", 1], false],
    [3, [0], false],
    [3, ["Mint", ["Tea"]], false],
    [3, { 0: "Mint", length: 1 }, false],
    [3, null, false],
  ] as const)
    assert.equal(
      valid(cloud(words), answer),
      ok,
      words + " " + JSON.stringify(answer),
    );
  assert.equal(valid(item(0, "text", "Blue"), ["Blue"]), false);
});

test("each word may be as long as the only word of an ordinary cloud", () => {
  const long = "a".repeat(40);
  assert.ok(valid(cloud(3), [long, "b".repeat(40), "c".repeat(40)]));
  assert.equal(valid(cloud(3), ["Mint", long + "a"]), false);
});

test("the same word twice from one player counts once, however it is typed", () => {
  assert.deepEqual(eachOnce(["Mint", "Tea"]), ["Mint", "Tea"]);
  assert.deepEqual(eachOnce(["Mint", " mint ", "Tea"]), ["Mint", "Tea"]);
  assert.deepEqual(eachOnce(["Åka", "Åka".normalize("NFD"), "aka"]), [
    "Åka",
    "aka",
  ]);
  assert.deepEqual(eachOnce(["rock’n’roll", "Rock'n'Roll", "a–b", "a-b"]), [
    "rock’n’roll",
    "a–b",
  ]);
});

test("one word alone is kept as in every cloud from before", () => {
  assert.equal(eachOnce(["Mint"]), "Mint");
  assert.equal(eachOnce(["Mint", "MINT"]), "Mint");
  for (const answer of [" Mint ", [2, 0], [0]])
    assert.deepEqual(eachOnce(answer), answer);
});

test("the words of an answer, and none for a choice", () => {
  assert.deepEqual(wordsOf("Mint"), ["Mint"]);
  assert.deepEqual(wordsOf(["Mint", "Tea"]), ["Mint", "Tea"]);
  assert.deepEqual(wordsOf([0, 1]), []);
});

test("the cloud counts how many players sent a word", () => {
  const results = [
    from("Ari", ["Mint", "Tea", "Ice"]),
    from("Bo", "mint"),
    from("Cy", ["TEA", "mint"]),
    // Nothing the server saves, but a count of players has to hold.
    from("Di", ["Ice", "ice"]),
  ];
  assert.deepEqual(wordCounts(results), [
    ["mint", 3],
    ["tea", 2],
    ["ice", 2],
  ]);
  assert.deepEqual(breakdown(cloud(3), results, 6), {
    correct: 0,
    wrong: 0,
    skipped: 2,
  });
  assert.equal(openHeadline(cloud(3), results), "Your words are in!");
});

test("hiding a word leaves the player's other words, and nothing of the hidden one", () => {
  const result: Result = from("Ari", ["Mint", "Tea", "Ice"]);
  assert.equal(shownResult(result), result);
  assert.ok(hasWord(result.answer, "mint"));
  assert.equal(hasWord(result.answer, "min"), false);
  result.hidden = hideWord(result, "mint");
  assert.deepEqual(shownResult(result), from("Ari", ["Tea", "Ice"]));
  result.hidden = hideWord(result, "tea");
  assert.deepEqual(shownResult(result), from("Ari", "Ice"));
  // Two hosts can hide the same word.
  result.hidden = hideWord(result, "tea");
  assert.deepEqual(result.hidden, ["mint", "tea"]);
  result.hidden = hideWord(result, "ice");
  assert.equal(shownResult(result), undefined);
  assert.deepEqual(result.answer, ["Mint", "Tea", "Ice"]);
});

test("hiding the only word of a player is saved as in every report from before", () => {
  const result = from("Ari", "Mint");
  const hidden = hideWord(result, "mint");
  assert.equal(hidden, true);
  assert.equal(shownResult({ ...result, hidden }), undefined);
});

test("reports name every word and mark only the hidden ones", () => {
  const q = cloud(3);
  assert.equal(answerText(q, ["Mint", "Tea"]), "Mint + Tea");
  assert.equal(reportedAnswer(q, "Mint", true), "Mint (hidden)");
  assert.equal(
    reportedAnswer(q, ["Mint", "Tea", "Ice"], ["mint", "ice"]),
    "Mint (hidden) + Tea + Ice (hidden)",
  );
  const round = {
    question: q,
    results: [
      from("Ari", ["Mint", "Tea"], { hidden: ["tea"] }),
      from("Bo", "=1+1"),
    ],
    participants: 3,
  };
  const { summary, responses } = describeRound(round);
  assert.equal(summary, "2 votes · 1 skipped");
  assert.deepEqual(
    responses.map(({ text }) => text),
    ["Ari · Mint + Tea (hidden)", "Bo · =1+1"],
  );
  assert.deepEqual(answersCsv([round]).split("\r\n").slice(1, 3), [
    '"How was your year?","Ari","Mint + Tea (hidden)",,',
    '"How was your year?","Bo","\'=1+1",,',
  ]);
});

test("words of one row cannot start a formula in a spreadsheet", () => {
  const results = [from("Ari", ["=A1", "Tea"]), from("Bo", ["a;=A1", "Tea"])];
  const csv = answersCsv([{ question: cloud(2), results }]);
  assert.match(csv, /"'=A1 \+ Tea"/);
  assert.match(csv, /"a;'=A1 \+ Tea"/);
});

test("practice takes several words without points or a broken streak", () => {
  const questions = [item(), cloud(3), item()];
  const answers: Answer[] = [[0], ["Mint", "Tea"], [0]];
  assert.equal(points(cloud(3), ["Mint", "Tea"], 1), 0);
  assert.equal(practiceScore(questions, answers), 2000);
  assert.deepEqual(practiceFeedback(questions, answers, 1), { streak: 0 });
  assert.equal(practiceFeedback(questions, answers, 2).streak, 2);
});

// As version 1.1.0 saved it. The text decides the version of a quiz.
const old =
  '{"id":"a","title":"Clouds","theme":"#005050","music":false,"questions":[' +
  '{"type":"cloud","prompt":"How was your year?","options":[],"correct":[],"seconds":20}]}';

test("a quiz keeps two or three words, and one leaves no trace", () => {
  for (const words of [2, 3])
    assert.equal(validate(quizOf(cloud(words))).questions[0].words, words);
  assert.equal(JSON.stringify(validate(JSON.parse(old))), old);
  assert.equal(JSON.stringify(validate(quizOf(cloud(1)))), old);
  const elsewhere = { ...blank("rating"), prompt: "Rate us", words: 3 };
  assert.equal("words" in validate(quizOf(elsewhere)).questions[0], false);
});

test("a quiz file cannot ask for another number of words", () => {
  for (const words of [0, 4, -1, 1.5, "2", null, [2]])
    assert.throws(
      () => validate(quizOf({ ...cloud(), words } as Question)),
      /questions 1 words/,
      JSON.stringify(words),
    );
});

test("another type of question does not take over the number of words", () => {
  const source = cloud(3);
  const text = changeQuestionType(source, "text");
  assert.equal("words" in text, false);
  assert.equal("words" in changeTypeAgain(text, "cloud", [source]), false);
});

test("a phone knows the number of words, and mixing keeps it", () => {
  assert.equal(withoutAnswer(cloud(3)).words, 3);
  assert.equal(mixQuiz(quizOf(cloud(3))).questions[0].words, 3);
});

test("the screens say how many words a player can send, and how many are left", () => {
  assert.equal(cloudTask(1), "Add to the word cloud");
  assert.equal(cloudTask(2), "Add up to 2 words to the word cloud");
  assert.equal(wordsLeft(["Mint", "Tea"], 3), "1 word left, or submit now");
  assert.equal(wordsLeft([], 3), "3 words left");
  assert.equal(
    wordsLeft(["Mint", "Tea"], 2),
    "No words left. Submit to send them.",
  );
});
