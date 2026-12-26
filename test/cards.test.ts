import test from "node:test";
import assert from "node:assert/strict";
import {
  asked,
  cardsUpTo,
  isCard,
  isLastStep,
  nameAt,
  questionNumber,
} from "../src/cards.ts";
import {
  changeQuestionType,
  changeTypeAgain,
  firstDraftIssue,
  insertQuestions,
  withTimer,
} from "../src/draft.ts";
import { mixQuiz } from "../src/mix.ts";
import { blank, validate } from "../src/quiz.ts";
import { awardsPoints, isLiveOnly, isScored, valid } from "../src/scoring.ts";
import { kinds, type Question, type Quiz } from "../src/types.ts";

// A title card stands between the questions, for a new round or a break.

const card = (prompt: string, patch: Partial<Question> = {}): Question => ({
  ...blank("title"),
  prompt,
  ...patch,
});
const ask = (prompt: string): Question => ({
  ...blank(),
  prompt,
  options: [{ text: "Yes" }, { text: "No" }],
});
const quiz = (...questions: Question[]): Quiz => ({
  id: "a",
  title: "Friday",
  theme: "#005050",
  music: false,
  questions,
});
const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const evening = [
  card("Food"),
  ask("one"),
  ask("two"),
  card("Break"),
  card("Music"),
  ask("three"),
  card("Thanks"),
];

test("questions keep their numbers whatever stands between them", () => {
  assert.deepEqual(
    evening.map((_, i) => nameAt(evening, i)),
    [
      "Title card 1",
      "Question 1",
      "Question 2",
      "Title card 2",
      "Title card 3",
      "Question 3",
      "Title card 4",
    ],
  );
  assert.equal(asked(evening).length, 3);
  assert.deepEqual(
    evening.map((_, index) =>
      questionNumber({ index, cards: cardsUpTo(evening, index) }),
    ),
    // A card counts the questions before it.
    [0, 1, 2, 2, 2, 3, 3],
  );
  assert.equal(questionNumber({ index: 4 }), 5, "a quiz without cards");
});

test("the podium comes last, after a card at the end as well", () => {
  const last = evening.map((_, index) =>
    isLastStep({
      index,
      cards: cardsUpTo(evening, index),
      cardNext: evening[index + 1] && isCard(evening[index + 1]),
      total: 3,
    }),
  );
  assert.deepEqual(last, [false, false, false, false, false, false, true]);
  assert.equal(isLastStep({ index: 1, total: 2 }), true);
  assert.equal(isLastStep({ index: 0, total: 2 }), false);
});

test("a card takes no answer, has no points and needs no room of players", () => {
  const q = card("Break", { golden: true, closest: true });
  for (const answer of [[], [0], [1], "", "Break", null, undefined])
    assert.equal(valid(q, answer), false, JSON.stringify(answer));
  assert.equal(isScored(q), false);
  assert.equal(awardsPoints(q), false);
  assert.equal(isLiveOnly(q), false);
  assert.ok(!(kinds as readonly string[]).includes(q.type));
});

test("a card is saved with its text and photo, and without what only questions use", () => {
  const words = "Back at 21.15.\nSnacks are in the kitchen.";
  const saved = validate(
    quiz(
      card(" Break ", {
        text: ` ${words} `,
        image,
        golden: true,
        stepPhoto: true,
        meme: { text: "Ha", motion: "pop" },
      }),
      { ...ask("one"), text: "left over from a card" },
    ),
  );
  assert.deepEqual(saved.questions, [
    card("Break", { text: words, image }),
    ask("one"),
  ]);
  // What is exported can be imported again, as often as anyone likes.
  const again = JSON.parse(JSON.stringify(saved));
  assert.deepEqual(validate(again, { fromFile: true }), saved);
  assert.deepEqual(
    validate(quiz(card("Break", { text: "  " }))).questions,
    [card("Break")],
    "a card needs no text, and a draft may start with cards alone",
  );
});

test("a card that asks something after all is refused, by its own name", () => {
  const refused = (patch: Partial<Question>) => () =>
    validate(quiz(card("Food"), ask("one"), card("Break", patch)));
  assert.throws(
    refused({ options: [{ text: "Yes" }, { text: "No" }] }),
    /^Error: Title card 2 · Unexpected choices/,
  );
  for (const correct of [[0], "Yes"])
    assert.throws(
      refused({ correct }),
      /^Error: Title card 2 · A title card has no answer/,
    );
  assert.throws(refused({ text: "x".repeat(301) }), /text/);
  assert.doesNotThrow(refused({ text: "x".repeat(300) }));
  assert.throws(
    () => validate(quiz(card("Food"), { ...ask("one"), correct: [] })),
    /^Error: Question 1 · /,
  );
});

test("the editor points to an empty heading, and counts questions as the players do", () => {
  assert.deepEqual(firstDraftIssue(quiz(ask("one"), card(" "))), {
    index: 1,
    field: "prompt",
    message: "Title card 1 · Enter a heading.",
  });
  // A meme without a photo is left out of a card, so there is nothing to fix.
  const meme = { text: "Ha", motion: "pop" as const };
  assert.deepEqual(firstDraftIssue(quiz(card("Food", { meme }), ask(""))), {
    index: 1,
    field: "prompt",
    message: "Question 1 · Enter a question.",
  });
  assert.equal(firstDraftIssue(quiz(...evening)), undefined);
});

test("a question can become a card and come back with its answers", () => {
  const q: Question = {
    ...ask("one"),
    image,
    seconds: 45,
    golden: true,
    meme: { image, text: "Ha", motion: "pop" },
  };
  const changed = changeQuestionType(q, "title");
  assert.deepEqual(changed.options, []);
  assert.deepEqual(changed.correct, []);
  assert.equal(changed.prompt, "one");
  assert.equal(changed.image, image);
  assert.deepEqual(changed.meme, q.meme, "saving leaves it out, not a detour");
  const { golden: _, ...rest } = q;
  assert.deepEqual(changeTypeAgain(changed, "single", [q]), rest);
  // Nobody could fix a time that the card does not show.
  assert.equal(changeQuestionType({ ...q, seconds: 0 }, "title").seconds, 20);
  assert.equal(changeQuestionType({ ...q, seconds: 0 }, "poll").seconds, 0);
});

test("one timer for all questions leaves the cards alone", () => {
  assert.deepEqual(
    withTimer([card("Food"), ask("one")], 45).map((q) => q.seconds),
    [20, 45],
  );
});

test("a card with only a text is work that a pasted question must not replace", () => {
  const added = (first: Question) =>
    insertQuestions(quiz(first), 0, [ask("one")]).length;
  assert.equal(added(card("")), 1);
  assert.equal(added(card("", { text: "Back soon" })), 2);
});

test("mixing keeps every card in place and every question in its round", () => {
  const rounds = [
    ask("before"),
    card("Food"),
    ...["f1", "f2", "f3", "f4"].map(ask),
    card("Break"),
    card("Music"),
    ...["m1", "m2", "m3"].map(ask),
  ];
  const orders = new Set<string>();
  for (let seed = 0; seed < 60; seed++) {
    let next = seed;
    const random = (max: number) => (next = (next * 7 + 3) % 1009) % max;
    const mixed = mixQuiz(quiz(...rounds), random).questions;
    const names = mixed.map(({ prompt }) => prompt);
    const place = [1, 6, 7];
    assert.deepEqual(
      place.map((i) => names[i]),
      ["Food", "Break", "Music"],
    );
    assert.equal(names[0], "before");
    assert.deepEqual(names.slice(2, 6).sort(), ["f1", "f2", "f3", "f4"]);
    assert.deepEqual(names.slice(8).sort(), ["m1", "m2", "m3"]);
    orders.add(names.join());
  }
  assert.ok(orders.size > 20, "the questions of a round do change places");
});
