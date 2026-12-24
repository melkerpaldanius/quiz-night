import test from "node:test";
import assert from "node:assert/strict";
import {
  copyQuestion,
  duplicateQuiz,
  firstDraftIssue,
  validTimer,
  withTimer,
} from "../src/draft.ts";
import { blank, parsePaste, validate } from "../src/quiz.ts";
import type { Quiz } from "../src/types.ts";

function draft(): Quiz {
  return {
    id: "original",
    title: "Friday",
    music: false,
    theme: "#005050",
    questions: parsePaste("Even?\n* 2\n3\n* 4\n\nOdd?\n2\n* 3"),
  };
}

test("a quiz copy starts with no id and owns its nested answers", () => {
  const original = draft();
  const copy = duplicateQuiz(original);
  assert.deepEqual(copy, { ...original, id: "", title: "Copy of Friday" });
  copy.questions[0].options[0].text = "Changed";
  assert.deepEqual(original, draft());
});

test("copying a long title respects the title limit without splitting an emoji", () => {
  const source = { ...draft(), title: "A".repeat(91) + "🎲 Finals" };
  const copy = duplicateQuiz(source);
  assert.equal(copy.title, "Copy of " + "A".repeat(91));
  assert.doesNotThrow(() => validate(copy));
});

test("question copies keep photos and separate answer keys in the middle and at the end", () => {
  const { questions } = draft();
  questions[0].image =
    "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const [first, second] = questions;
  const copied = copyQuestion(questions, 0);
  assert.deepEqual(copied, [first, first, second]);
  assert.deepEqual(copyQuestion(questions, 1), [first, second, second]);
  assert.ok(Array.isArray(copied[1].correct));
  copied[1].correct.pop();
  assert.deepEqual(first.correct, [0, 2]);
  assert.equal(questions.length, 2);
});

test("bulk edits preserve mixed question types and allow both timer limits", () => {
  const list = [
    ...draft().questions,
    { ...blank("rating"), prompt: "Rate us" },
  ];
  const before = structuredClone(list);
  for (const seconds of [5, 300])
    assert.deepEqual(
      withTimer(list, seconds),
      before.map((q) => ({ ...q, seconds })),
    );
  assert.deepEqual(list, before);
});

test("invalid timers leave every question untouched", () => {
  const { questions } = draft();
  for (const seconds of [0, 4, 10.5, 301, NaN, Infinity]) {
    assert.equal(validTimer(seconds), false);
    assert.deepEqual(withTimer(questions, seconds), draft().questions);
  }
});

test("title errors take precedence over a missing prompt and invalid timer", () => {
  const quiz = draft();
  quiz.title = " ";
  quiz.questions[0].prompt = "\t";
  quiz.questions[0].seconds = 0;
  assert.equal(firstDraftIssue(quiz)?.field, "title");
  quiz.title = "Ready";
  assert.equal(firstDraftIssue(quiz)?.field, "prompt");
  quiz.questions[0].prompt = "Ready?";
  assert.equal(firstDraftIssue(quiz)?.field, "seconds");
});

test("the first empty choice comes before an invalid prompt in a later question", () => {
  const quiz = draft();
  quiz.questions[0].options[2].text = " ";
  quiz.questions[1].prompt = "";
  assert.equal(firstDraftIssue(quiz)?.field, "option-2");
  quiz.questions[0].options[2].image =
    "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  assert.equal(firstDraftIssue(quiz)?.index, 1);
});

test("picture choices flag the missing image even when an answer has text", () => {
  const quiz = draft();
  const picture = quiz.questions[1];
  picture.type = "picture";
  picture.options[0].image =
    "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  assert.equal(firstDraftIssue(quiz)?.field, "photo-1");
});

test("open questions do not require a key, while scored questions point to the key", () => {
  const quiz = draft();
  for (const type of [
    "poll",
    "anonymous",
    "cloud",
    "rating",
    "text",
    "number",
    "multi",
  ] as const) {
    const q = blank(type);
    q.prompt = "Ready?";
    q.correct = typeof q.correct === "string" ? "" : [];
    q.options.forEach((o, i) => (o.text = String(i)));
    quiz.questions = [q];
    if (type === "multi" || type === "text" || type === "number") {
      assert.throws(() => validate(quiz));
      assert.equal(firstDraftIssue(quiz)?.field, "correct", type);
    } else {
      assert.doesNotThrow(() => validate(quiz));
      assert.equal(firstDraftIssue(quiz), undefined, type);
    }
  }
});
