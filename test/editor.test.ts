import { kinds, type Kind } from "../src/types.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { duplicateQuiz } from "../src/draft.ts";
import { parsePaste, quizFile, validate, blank } from "../src/quiz.ts";
import { starters } from "../src/starter.ts";

const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const pasted = `Capital of France?
* Paris
Milan
Lisbon

Which are even?
* 2
3
* 4
5`;

test("paste detects the number of correct answers and rejects incomplete questions", () => {
  const questions = parsePaste(pasted);
  assert.equal(questions.length, 2);
  assert.throws(() => parsePaste("Only a question"));
  assert.throws(() => parsePaste("Prompt?\n* yes\n" + "n".repeat(121)));
  assert.throws(() => parsePaste("x".repeat(301) + "\n* yes\nno"));

  const six = parsePaste("Which day?\n* A\nB\nC\nD\nE\n* F");
  assert.deepEqual(six[0].correct, [0, 5]);
  assert.throws(
    () => parsePaste("Too many?\n* A\nB\nC\nD\nE\nF\nG"),
    /2–6 choices/,
  );
});

test("validate scoring keys, count and images", () => {
  const base = {
    id: "first",
    title: "Paris",
    theme: "#5f35f2",
    music: true,
    questions: parsePaste(pasted),
  };
  const [q, multi] = base.questions;
  assert.deepEqual(q.correct, [0]);
  assert.deepEqual(multi.correct, [0, 2]);
  assert.equal(multi.type, "multi");
  assert.deepEqual(validate(base), base);
  for (const change of [
    { correct: [1, 2] },
    { correct: [3] },
    { image: "file:///x" },
    { image: "data:image/png;base64,abc123" },
    { image: "data:image/png;base64,AAAA" },
    { image: "https://x.y" },
    { seconds: -5 },
    { type: "x" },
    { options: [{ text: "a" }] },
    { prompt: " " },
  ])
    assert.throws(() =>
      validate({ ...base, questions: [{ ...q, ...change }] }),
    );
});

test("all seventeen question types round-trip with appropriate answer keys", () => {
  const questions = kinds.map((type) => {
    const q = blank(type);
    q.prompt = type;
    if (type === "text") q.correct = "text";
    if (type === "number") q.correct = "12";
    if (type === "ends") q.ends = ["Left", "Right"];
    if (type === "spot")
      Object.assign(q, { image, correct: [1, 2, 500, 10_000, 1] });
    if (type === "picture") q.options.forEach((o) => (o.image = image));
    else if (type !== "boolean")
      q.options.forEach((o, i) => (o.text = String(i)));
    return q;
  });
  const quiz = {
    id: "z",
    title: "Every type",
    music: false,
    theme: "#141748",
    questions,
  };
  assert.equal(questions.length, 17);
  assert.deepEqual(validate(JSON.parse(JSON.stringify(quiz))), quiz);
});

test("number keys and answers share exact decimal validation", () => {
  const quiz = { id: "quiz", title: "Numbers", theme: "#5937dc", music: true };
  const check = (correct: string) =>
    validate({
      ...quiz,
      questions: [{ ...blank("number"), prompt: "How many?", correct }],
    });
  for (const key of ["0x11", "NaN", "--2", "0b10"])
    assert.throws(() => check(key));
  for (const key of ["+1.100", "-7.2e-4", "9007199254740993", "1e600"])
    assert.equal(check(key).questions[0].correct, key);
});
test("old number keys import as decimal values without loosening normal validation", async () => {
  const quiz = {
    title: "Older export",
    id: "legacy",
    theme: "#123456",
    music: false,
    questions: ["0x11", "0b11", "0o11"].map((correct) => ({
      ...blank("number"),
      prompt: "How many?",
      correct,
    })),
  };
  assert.throws(() => validate(quiz));
  assert.deepEqual(
    validate(quiz, { fromFile: true }).questions.map((q) => q.correct),
    ["17", "3", "9"],
  );
  assert.equal(quiz.questions[0].correct, "0x11");
  assert.throws(() => validate({ questions: [{}] }, { fromFile: true }));
});

test("pasting Windows line breaks and whitespace preserves the multi-select keys", () => {
  assert.deepEqual(
    parsePaste(
      pasted.replaceAll("\n", "\r\n").replace("\r\n\r\n", "\r\n  \r\n"),
    ),
    parsePaste(pasted),
  );
});

test("a malformed second block identifies its position without returning a partial quiz", () => {
  assert.throws(
    () => parsePaste("One?\n* Yes\nNo\n\nTwo?\nYes\nNo"),
    /Question 2/,
  );
});

test("quiz validation accepts 100 questions and rejects 101", () => {
  const [q] = parsePaste(pasted);
  const quiz = {
    id: "",
    title: "Long quiz",
    theme: "#005050",
    music: false,
    questions: Array(100).fill(q),
  };
  assert.equal(validate(quiz).questions.length, 100);
  quiz.questions.push(q);
  assert.throws(() => validate(quiz), /questions/);
});

test("photo validation checks signatures for GIF and WebP files", () => {
  const [question] = parsePaste(pasted);
  const quiz = {
    id: "",
    title: "Pictures",
    theme: "#005050",
    music: false,
    questions: [question],
  };
  for (const [mime, bytes] of [
    ["gif", "R0lGODlh"],
    ["webp", "UklGRgAA"],
  ]) {
    question.image = "data:image/" + mime + ";base64," + bytes;
    assert.doesNotThrow(() => validate(quiz));
    question.image = "data:image/" + mime + ";base64,AAAA";
    assert.throws(() => validate(quiz));
  }
});

test("a popular vote needs two to six answers and never stores a correct one", () => {
  const quiz = (count: number, correct: number[] = []) => ({
    id: "p",
    title: "Votes",
    music: false,
    theme: "#141748",
    questions: [
      {
        ...blank("popular"),
        prompt: "Best snack?",
        options: Array.from({ length: count }, (_, i) => ({ text: "S" + i })),
        correct,
      },
    ],
  });
  for (const count of [2, 3, 4, 5, 6])
    assert.deepEqual(validate(quiz(count)), quiz(count));
  for (const count of [0, 1, 7]) assert.throws(() => validate(quiz(count)));
  assert.throws(() => validate(quiz(3, [1])), /correct answers/);
});

test("a meme needs a photo, keeps its quote and survives an export", () => {
  const meme = { image, text: "Told you so", motion: "bounce" };
  const quiz = (patch: object) => ({
    id: "m",
    title: "Memes",
    music: false,
    theme: "#141748",
    questions: [
      {
        ...blank("poll"),
        prompt: "Q?",
        options: [{ text: "a" }, { text: "b" }],
      },
    ].map((q) => ({ ...q, ...patch })),
  });
  const checked = validate(quiz({ meme }));
  assert.deepEqual(checked, quiz({ meme }));
  assert.deepEqual(validate(JSON.parse(JSON.stringify(checked))), checked);
  const trimmed = validate(quiz({ meme: { ...meme, text: "  Hi  " } }));
  assert.equal(trimmed.questions[0].meme?.text, "Hi");
  assert.doesNotThrow(() => validate(quiz({ meme: { ...meme, text: "" } })));
  assert.doesNotThrow(() =>
    validate(quiz({ meme: { ...meme, text: "x".repeat(120) } })),
  );
  for (const wrong of [
    { image: undefined },
    { image: "https://example.com/a.png" },
    { text: "x".repeat(121) },
    { text: undefined },
    { motion: "spin" },
    { motion: undefined },
  ])
    assert.throws(() => validate(quiz({ meme: { ...meme, ...wrong } })));
});

test("a quiz from before memes stays exactly the same", () => {
  const old = {
    id: "o",
    title: "Old",
    music: false,
    theme: "#141748",
    questions: parsePaste(pasted),
  };
  const checked = validate(old);
  assert.deepEqual(checked, old);
  for (const q of checked.questions) assert.ok(!("meme" in q));
});

test("a meme is optional: one that was added but left empty is dropped", () => {
  const quiz = (meme: object) => ({
    id: "e",
    title: "Empty",
    music: false,
    theme: "#141748",
    questions: parsePaste(pasted).map((q) => ({ ...q, meme })),
  });
  for (const text of ["", "   "])
    for (const q of validate(quiz({ text, motion: "pop" })).questions)
      assert.equal(q.meme, undefined);
  // A quote without a photo is unfinished work, so nothing is thrown away.
  assert.throws(() => validate(quiz({ text: "Hi", motion: "pop" })));
});

test("the settings of a quiz survive an export, and an old quiz has none", () => {
  const old = {
    id: "a",
    title: "Friday",
    theme: "#005050",
    music: false,
    questions: [
      {
        type: "single",
        prompt: "Capital of France?",
        options: [{ text: "Paris" }, { text: "London" }],
        correct: [0],
        seconds: 20,
      },
    ],
  };
  assert.equal(JSON.stringify(validate(old)), JSON.stringify(old));
  const { questions, ...settings } = old;
  const chosen = { ...settings, samePoints: true, secret: true, questions };
  assert.deepEqual(validate(JSON.parse(JSON.stringify(chosen))), chosen);
  const off = { ...old, samePoints: false, secret: false };
  assert.deepEqual(validate(off), old);
  assert.throws(() => validate({ ...old, samePoints: "yes" }));
  const { theme, music: _, ...rest } = old;
  const tune = (tune: string, music = true) =>
    validate({ ...rest, theme, music, tune });
  assert.equal(tune("moon").tune, "moon");
  // Neither the first tune nor a silent quiz needs a note of it.
  assert.ok(!("tune" in tune("owl")) && !("tune" in tune("moon", false)));
  assert.throws(() => tune("waltz"));
});

test("every type with choices takes up to six answers, and the key can name each", () => {
  const quiz = (type: Kind, count: number, correct: number[]) => ({
    id: "six",
    title: "Six",
    music: false,
    theme: "#141748",
    questions: [
      {
        ...blank(type),
        prompt: "Which day suits you?",
        options: Array.from({ length: count }, (_, i) => ({
          text: "Day " + i,
          ...(type === "picture" && { image }),
        })),
        correct,
      },
    ],
  });
  const places = (count: number) => [...Array(count).keys()];
  const keys: Partial<Record<Kind, (count: number) => number[]>> = {
    single: (count) => [count - 1],
    picture: (count) => [count - 1],
    multi: places,
    order: (count) => places(count).reverse(),
    poll: () => [],
    anonymous: () => [],
    popular: () => [],
  };
  for (const [type, key] of Object.entries(keys) as [
    Kind,
    (count: number) => number[],
  ][]) {
    for (const count of [5, 6]) {
      const whole = quiz(type, count, key(count));
      assert.deepEqual(validate(whole), whole, type + count);
    }
    assert.throws(() => validate(quiz(type, 7, key(7))), /options|answers/);
  }
  assert.throws(() => validate(quiz("single", 6, [6])));
  assert.throws(() => validate(quiz("boolean", 6, [0])), /True and False/);
});

test("a quiz can have a cover, which counts towards its size", () => {
  const cover = "data:image/jpeg;base64,/9j/" + "A".repeat(400);
  const plain = validate(starters[0]);
  assert.ok(!("image" in plain));
  const covered = validate({ ...plain, image: cover });
  assert.equal(covered.image, cover);
  assert.deepEqual(validate(JSON.parse(JSON.stringify(covered))), covered);
  assert.equal(duplicateQuiz(covered).image, cover);
  for (const image of [
    "https://example.com/a.jpg",
    "data:text/html;base64,QQ==",
  ])
    assert.throws(() => validate({ ...plain, image }));
  const large = "data:image/jpeg;base64,/9j/" + "A".repeat(1_900_000);
  const questions = [..."BCDE"].map((letter) => ({
    ...plain.questions[0],
    image: large.replaceAll("A", letter),
  }));
  assert.ok(validate({ ...plain, questions }));
  assert.throws(
    () => validate({ ...plain, questions, image: large }),
    /too large/,
  );
});

test("only an open question keeps the choice to show names", () => {
  const read = (type: Kind, more: object) =>
    validate({
      ...starters[0],
      questions: [{ ...blank(type), prompt: "What would you bring?", ...more }],
    }).questions[0];
  assert.deepEqual(blank("open").options, []);
  assert.equal(read("open", { named: true }).named, true);
  assert.ok(!("named" in read("open", { named: false })));
  assert.ok(!("named" in read("open", {})));
  assert.ok(!("named" in read("cloud", { named: true })));
  assert.throws(() => read("open", { named: "yes" }));
  assert.throws(() => read("open", { correct: "A knife" }), /correct answers/);
  assert.throws(() => read("open", { options: [{ text: "A" }] }), /Unexpected/);
});

test("the file of a quiz reads back as the same quiz, and a broken one gives none", async () => {
  const quiz = {
    id: "first",
    title: "Paris",
    theme: "#5f35f2",
    music: true,
    samePoints: true,
    secret: true,
    questions: parsePaste(pasted),
  };
  const file = quizFile(quiz);
  assert.equal(file.type, "application/json");
  assert.deepEqual(
    validate(JSON.parse(await file.text()), { fromFile: true }),
    quiz,
  );
  assert.throws(() => quizFile({ ...quiz, title: "" }));
});

test("wide speed survives export and import while old quizzes remain classic", async () => {
  const quiz = {
    id: "synthetic",
    title: "Round",
    theme: "#005050",
    music: false,
    questions: parsePaste("Question?\n* Yes\nNo"),
  };
  assert.equal(validate(quiz).speedMode, undefined);
  const wide = { ...quiz, speedMode: "wide" as const };
  assert.deepEqual(
    validate(JSON.parse(await quizFile(wide).text()), { fromFile: true }),
    wide,
  );
  assert.throws(() => validate({ ...quiz, speedMode: "other" }));
});
