import test from "node:test";
import assert from "node:assert/strict";
import {
  changeQuestionType,
  changeTypeAgain,
  changePhoto,
  copyQuestion,
  duplicateQuiz,
  firstAdded,
  firstDraftIssue,
  insertQuestions,
  moveQuestion,
  validTimer,
  withTimer,
} from "../src/draft.ts";
import { blank, parsePaste, validate } from "../src/quiz.ts";
import { points } from "../src/scoring.ts";
import type { Kind, Question, Quiz } from "../src/types.ts";
import { item } from "./question.ts";

function draft(): Quiz {
  return {
    id: "original",
    title: "Friday",
    music: false,
    theme: "#005050",
    questions: parsePaste("Even?\n* 2\n3\n* 4\n\nOdd?\n2\n* 3"),
  };
}

test("changing a spot photo clears its answer circle, but keeping it preserves the circle", () => {
  const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const otherImage = image + "=";
  const spot = { ...blank("spot"), image, correct: [0.25, 0.75, 0.1] };
  const before = structuredClone(spot);

  assert.deepEqual(changePhoto(spot, image), {
    image,
    stepPhoto: undefined,
  });
  assert.deepEqual(changePhoto(spot, otherImage), {
    image: otherImage,
    stepPhoto: undefined,
    correct: [],
  });
  assert.deepEqual(changePhoto(spot), {
    image: undefined,
    stepPhoto: undefined,
    correct: [],
  });
  assert.deepEqual(spot, before);
});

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
    "popular",
    "favorites",
    "cloud",
    "open",
    "rating",
    "ratings",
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

test("choice conversions retain the keyed option, photos and grading without mutating the source", () => {
  const img = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  const types = ["single", "multi", "picture"] as const;
  for (const type of types) {
    const original = {
      ...blank(type),
      prompt: "Which animal?",
      seconds: 45,
      image: img,
      options: ["Fox", "Owl", "Bear", "Rabbit"].map((text) => ({
        text,
        image: img,
      })),
      correct: [3],
    };
    const before = structuredClone(original);
    for (const next of types) {
      const converted = changeQuestionType(original, next);
      assert.deepEqual(
        converted,
        { ...before, type: next },
        type + " to " + next,
      );
      assert.equal(points(converted, [3], 1), 1000);
      assert.equal(points(converted, [0], 1), 0);
    }
    assert.deepEqual(original, before);
  }
});

test("multiple or missing selections require a decision when switching to one answer", () => {
  const source = draft().questions[0];
  for (const correct of [[0, 2], []]) {
    for (const next of ["single", "picture"] as const) {
      const converted = changeQuestionType({ ...source, correct }, next);
      assert.deepEqual(converted.correct, []);
      if (next === "single") {
        const quiz = { ...draft(), questions: [converted] };
        assert.equal(firstDraftIssue(quiz)?.field, "correct");
        assert.throws(() => validate(quiz), /correct answers/);
      }
    }
  }
});

test("ordering positions and ungraded poll choices never become an answer key", () => {
  const source = draft().questions[0];
  for (const kind of [
    "order",
    "poll",
    "anonymous",
    "popular",
    "favorites",
  ] as const) {
    const converted = changeQuestionType(source, kind);
    assert.deepEqual(converted.correct, kind === "order" ? [0, 1, 2] : []);
    for (const next of ["multi", "single", "picture"] as const)
      assert.deepEqual(changeQuestionType(converted, next).correct, []);
  }
});

test("fresh formats retain their own defaults and never inherit unrelated answer indices", () => {
  const source = draft().questions[1];
  for (const kind of [
    "boolean",
    "text",
    "number",
    "cloud",
    "open",
    "rating",
  ] as const) {
    const converted = changeQuestionType(source, kind);
    assert.deepEqual(converted, {
      ...blank(kind),
      prompt: source.prompt,
      seconds: source.seconds,
    });
  }
  assert.deepEqual(
    changeQuestionType(blank("boolean"), "single"),
    blank("single"),
  );
});

test("a meme without a photo points to the photo, after the fields above it", () => {
  const quiz = draft();
  quiz.questions[1].meme = { text: "Told you so", motion: "glide" };
  assert.throws(() => validate(quiz));
  assert.deepEqual(firstDraftIssue(quiz), {
    index: 1,
    field: "meme-photo",
    message: "Question 2 · Add a photo to the meme.",
  });
  quiz.questions[1].correct = [];
  assert.equal(firstDraftIssue(quiz)?.field, "correct");
});

test("an empty meme is never something to fix", () => {
  const quiz = draft();
  quiz.questions[0].meme = { text: " ", motion: "glide" };
  assert.equal(firstDraftIssue(quiz), undefined);
});

test("a meme follows its question to a new type and into an independent copy", () => {
  const meme = { image: "m", text: "Told you so", motion: "pop" as const };
  const source = { ...draft().questions[0], meme };
  assert.deepEqual(changeQuestionType(source, "cloud").meme, meme);
  const [, copy] = copyQuestion([source], 0);
  assert.deepEqual(copy.meme, meme);
  copy.meme!.text = "Changed";
  assert.equal(source.meme.text, "Told you so");
});

const prompts = (questions: Question[]) => questions.map((q) => q.prompt);
const asked = (...names: string[]) =>
  names.map((prompt) => ({ ...item(2), prompt }));

test("picked questions land after the current one, in their own order", () => {
  const quiz = { ...draft(), questions: asked("a", "b", "c") };
  const picked = asked("x", "y");
  for (const [index, expected] of [
    [0, "axybc"],
    [2, "abcxy"],
  ] as const)
    assert.equal(
      prompts(insertQuestions(quiz, index, picked)).join(""),
      expected,
    );
  assert.deepEqual(prompts(quiz.questions), ["a", "b", "c"]);
});

test("the first added question is where the host continues, also in an untouched draft", () => {
  const quiz = { ...draft(), questions: asked("a", "b", "c") };
  for (const index of [0, 1, 2]) {
    const list = insertQuestions(quiz, index, asked("x", "y"));
    assert.equal(list[firstAdded(quiz.questions, index)].prompt, "x");
  }
  const fresh = { ...draft(), questions: [blank()] };
  const list = insertQuestions(fresh, 0, asked("x", "y"));
  assert.equal(list[firstAdded(fresh.questions, 0)].prompt, "x");
});

test("a question trades places with its neighbour and takes nothing else along", () => {
  const questions = asked("a", "b", "c", "d");
  const moved = (index: number, delta: number) =>
    prompts(moveQuestion(questions, index, delta)).join("");
  assert.deepEqual(
    [moved(0, 1), moved(1, 1), moved(2, 1)],
    ["bacd", "acbd", "abdc"],
  );
  assert.deepEqual([moved(1, -1), moved(3, -1)], ["bacd", "abdc"]);
  assert.equal(prompts(questions).join(""), "abcd");
});

test("picked questions bring everything along and are independent of the original", () => {
  const meme = { image: "/images/m", text: "Ha", motion: "pop" as const };
  const [source] = asked("x").map((q) => ({
    ...q,
    seconds: 45,
    golden: true,
    meme,
  }));
  const before = structuredClone(source);
  const questions = insertQuestions({ ...draft(), questions: asked("a") }, 0, [
    source,
  ]);
  assert.deepEqual(questions[1], source);
  questions[1].options[0].text = "Changed";
  questions[1].meme!.text = "Changed";
  assert.deepEqual(source, before);
});

test("an untouched new draft is replaced, and any work in it is kept", () => {
  const fresh = { ...draft(), questions: [blank()] };
  assert.deepEqual(prompts(insertQuestions(fresh, 0, asked("x"))), ["x"]);
  for (const patch of [
    { prompt: "Half a quest" },
    { image: "/images/1" },
    { options: [{ text: "Yes" }, { text: "" }] },
    { meme: { text: "Ha", motion: "pop" as const } },
    { ...blank("text"), correct: "Paris" },
  ]) {
    const quiz = { ...fresh, questions: [{ ...blank(), ...patch }] };
    assert.equal(insertQuestions(quiz, 0, asked("x")).length, 2);
  }
});

test("too many or too large questions add nothing", () => {
  const many = (n: number) => asked(...Array(n).fill("q"));
  const quiz = { ...draft(), questions: many(98) };
  assert.equal(insertQuestions(quiz, 0, many(2)).length, 100);
  assert.throws(() => insertQuestions(quiz, 0, many(3)), /up to 100 questions/);
  const heavy = (n: number) =>
    many(n).map((q) => ({ ...q, image: "x".repeat(1_900_000) }));
  const large = { ...draft(), questions: heavy(2) };
  assert.equal(insertQuestions(large, 0, heavy(2)).length, 4);
  assert.throws(() => insertQuestions(large, 0, heavy(3)), /8 MB per quiz/);
  assert.equal(large.questions.length, 2);
});

test("stepping through the types brings the answers back as soon as a type can hold them", () => {
  const options = ["Rome", "Paris", "London", "Oslo"].map((text) => ({ text }));
  const start = { ...blank("single"), prompt: "Where?", options, correct: [1] };
  const walk = (first: Question, ...types: Kind[]) => {
    const seen: Question[] = [];
    let q = first;
    for (const type of types) {
      const next = changeTypeAgain(q, type, seen);
      seen.unshift(q);
      q = next;
    }
    return q;
  };
  // Down, down and up again in the menu passes True or false.
  const picture = walk(start, "multi", "boolean", "picture");
  assert.deepEqual([picture.options, picture.correct], [options, [1]]);
  assert.deepEqual(walk(start, "text", "single"), start);
  assert.deepEqual(walk(start, "rating", "cloud", "single"), start);
  // The latest version counts, not the first one.
  const edited = { ...start, options: options.slice(0, 2), correct: [0] };
  assert.deepEqual(
    changeTypeAgain({ ...blank("text"), prompt: "Where?" }, "single", [
      edited,
      start,
    ]).options,
    edited.options,
  );
  // Typed answers and their spellings stay with the type they were made for.
  const typed = { ...blank("text"), correct: "Paris", accept: ["Lutetia"] };
  assert.deepEqual(walk(typed, "single", "text"), blank("text"));
  // True or false has its own two answers, and nothing comes from nowhere.
  assert.deepEqual(walk(start, "boolean").options, blank("boolean").options);
  assert.deepEqual(walk(blank("single"), "text", "single"), blank("single"));
});
