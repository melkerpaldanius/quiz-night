import test from "node:test";
import assert from "node:assert/strict";
import { answerText, withoutAnswer } from "../src/answers.ts";
import {
  changePhoto,
  changeQuestionType,
  changeTypeAgain,
  copyQuestion,
  firstDraftIssue,
  isUntouched,
} from "../src/draft.ts";
import { mixOrdering, mixQuiz } from "../src/mix.ts";
import { practiceFeedback, practiceScore } from "../src/practice.ts";
import { blank, validate } from "../src/quiz.ts";
import { describeRound } from "../src/report.ts";
import { awardsPoints, isLiveOnly, isScored } from "../src/scoring.ts";
import { points, valid, worth } from "../src/scoring.ts";
import { answersCsv } from "../src/standings.ts";
import type { Question, Quiz } from "../src/types.ts";
import {
  areaAt,
  describeArea,
  describeSpot,
  isArea,
  isInside,
  isSpot,
  nudge,
  resize,
  shareOf,
  smallest,
  largest,
} from "../src/spot.ts";

// A key is [x, y, radius, width, height]. The first two are shares of the
// photo's own width and height, the others shares of its longer side.
const wide = [5000, 5000, 1000, 10_000, 5000];
const tall = [5000, 5000, 1000, 5000, 10_000];
const square = [5000, 5000, 1000, 10_000, 10_000];

test("a spot is two whole shares of the photo", () => {
  for (const spot of [
    [0, 0],
    [10_000, 0],
    [0, 10_000],
    [10_000, 10_000],
    [6200, 3000],
  ])
    assert.equal(isSpot(spot), true, String(spot));
  for (const spot of [
    [-1, 0],
    [0, -1],
    [10_001, 0],
    [0, 10_001],
    [0.5, 0],
    [0, 99.9],
    [NaN, 0],
    [0, NaN],
    [Infinity, 0],
    [],
    [5000],
    [5000, 5000, 5000],
    [5000, 5000, 1000, 10_000, 5000],
    ["5000", "5000"],
    [5000, null],
    [[5000], 5000],
    [, 5000],
    "5000,5000",
    "62% from left",
    5000,
    null,
    undefined,
    { 0: 5000, 1: 5000, length: 2 },
  ])
    assert.equal(isSpot(spot), false, JSON.stringify(spot));
});

test("the edge of the circle counts, and one step outside does not", () => {
  // On a photo of twice the width, the same distance is twice the share of the
  // height. An ellipse would treat both directions alike.
  for (const [key, across, down] of [
    [wide, 1000, 2000],
    [tall, 2000, 1000],
    [square, 1000, 1000],
  ])
    for (const side of [-1, 1]) {
      const name = `${key} ${side}`;
      const at = (dx: number, dy: number) =>
        isInside(key as number[], [5000 + side * dx, 5000 + side * dy]);
      assert.equal(at(across as number, 0), true, name);
      assert.equal(at((across as number) - 1, 0), true, name);
      assert.equal(at((across as number) + 1, 0), false, name);
      assert.equal(at(0, down as number), true, name);
      assert.equal(at(0, (down as number) - 1), true, name);
      assert.equal(at(0, (down as number) + 1), false, name);
    }
});

test("the circle is round between the directions, too", () => {
  // Three and four fifths of the radius meet exactly on the edge.
  assert.equal(isInside(square, [5600, 5800]), true);
  assert.equal(isInside(square, [5601, 5800]), false);
  assert.equal(isInside(square, [5600, 5801]), false);
  assert.equal(isInside(wide, [5600, 6600]), true);
  assert.equal(isInside(wide, [5601, 6600]), false);
  assert.equal(isInside(tall, [6200, 5800]), true);
  assert.equal(isInside(tall, [6200, 5801]), false);
  // The corner of the square around the circle.
  assert.equal(isInside(square, [5999, 5999]), false);
});

test("a circle in a corner takes the corner and nothing across the photo", () => {
  const corners = [
    [0, 0],
    [10_000, 0],
    [0, 10_000],
    [10_000, 10_000],
  ];
  for (const [width, height] of [
    [10_000, 5000],
    [5000, 10_000],
    [10_000, 10_000],
    // As narrow as a photo can be.
    [10_000, 1],
    [1, 10_000],
  ])
    for (const corner of corners) {
      const key = [...corner, smallest, width, height];
      assert.equal(isArea(key), true, String(key));
      assert.equal(isInside(key, corner), true, String(key));
      const opposite = corner.map((n) => 10_000 - n);
      assert.equal(isInside(key, opposite), false, String(key));
      for (const other of corners)
        if (Math.min(width, height) > smallest)
          assert.equal(
            isInside(key, other),
            other === corner,
            `${key} ${other}`,
          );
    }
});

test("only a whole circle on a photo with a shape can be a key", () => {
  for (const key of [wide, tall, square, [0, 0, smallest, 10_000, 1]])
    assert.equal(isArea(key), true, String(key));
  assert.equal(isArea([5000, 5000, largest, 10_000, 10_000]), true);
  for (const key of [
    [],
    [5000, 5000],
    [5000, 5000, 1000],
    [...wide, 1],
    [-1, 5000, 1000, 10_000, 5000],
    [5000, 10_001, 1000, 10_000, 5000],
    // Too small for a finger, or larger than the photo.
    [5000, 5000, smallest - 1, 10_000, 5000],
    [5000, 5000, largest + 1, 10_000, 5000],
    [5000, 5000, 0, 10_000, 5000],
    [5000, 5000, 1000.5, 10_000, 5000],
    [5000, 5000, NaN, 10_000, 5000],
    // One of the sides is the longer one.
    [5000, 5000, 1000, 9999, 5000],
    [5000, 5000, 1000, 10_000, 0],
    [5000, 5000, 1000, 10_000, -5000],
    [5000, 5000, 1000, 10_000, 10_001],
    ["5000", 5000, 1000, 10_000, 5000],
    "5000",
    null,
    undefined,
  ])
    assert.equal(isArea(key), false, JSON.stringify(key));
});

test("nothing is inside a key that is no circle, and no position that is none", () => {
  assert.equal(isInside([], [5000, 5000]), false);
  assert.equal(isInside([5000, 5000], [5000, 5000]), false);
  assert.equal(isInside("Paris", [5000, 5000]), false);
  assert.equal(isInside(wide, [5000]), false);
  assert.equal(isInside(wide, "5000"), false);
  assert.equal(isInside(wide, []), false);
});

test("a circle keeps the shape of its photo, whatever the number of pixels", () => {
  assert.deepEqual(areaAt([5000, 5000], 1000, 1200, 600), wide);
  assert.deepEqual(areaAt([5000, 5000], 1000, 300, 600), tall);
  assert.deepEqual(areaAt([0, 1], 700, 40, 30), [0, 1, 700, 10_000, 7500]);
  // A photo of one pixel in height still has a height.
  assert.deepEqual(areaAt([0, 0], 700, 40_000, 1), [0, 0, 700, 10_000, 1]);
  for (const [radius, kept] of [
    [0, smallest],
    [smallest, smallest],
    [1234.4, 1234],
    [largest, largest],
    [99_999, largest],
  ])
    assert.equal(areaAt([0, 0], radius, 30, 40)[2], kept);
});

test("a tap becomes a whole share, and one beside the photo its nearest edge", () => {
  assert.equal(shareOf(0, 358), 0);
  assert.equal(shareOf(358, 358), 10_000);
  assert.equal(shareOf(179, 358), 5000);
  assert.equal(shareOf(100, 358), 2793);
  assert.equal(shareOf(-3, 358), 0);
  assert.equal(shareOf(400, 358), 10_000);
  // A photo that is not on screen yet.
  assert.equal(shareOf(5, 0), 0);
});

test("arrow keys move a mark by one share in a hundred, five with Shift, and never off the photo", () => {
  const from = [5000, 5000];
  assert.deepEqual(nudge(from, "ArrowLeft", false), [4900, 5000]);
  assert.deepEqual(nudge(from, "ArrowRight", false), [5100, 5000]);
  assert.deepEqual(nudge(from, "ArrowUp", false), [5000, 4900]);
  assert.deepEqual(nudge(from, "ArrowDown", false), [5000, 5100]);
  assert.deepEqual(nudge(from, "ArrowLeft", true), [4500, 5000]);
  assert.deepEqual(nudge(from, "ArrowDown", true), [5000, 5500]);
  assert.deepEqual(nudge([30, 9990], "ArrowLeft", false), [0, 9990]);
  assert.deepEqual(nudge([30, 9990], "ArrowDown", true), [30, 10_000]);
  for (const key of ["Enter", "a", "Tab", "constructor", "PageDown"])
    assert.equal(nudge(from, key, false), undefined, key);
});

test("a new size keeps the place and the shape", () => {
  assert.deepEqual(resize(wide, 2000), [5000, 5000, 2000, 10_000, 5000]);
  assert.deepEqual(resize(wide, 1), [5000, 5000, smallest, 10_000, 5000]);
  assert.deepEqual(resize(wide, 9e9), [5000, 5000, largest, 10_000, 5000]);
});

test("a position is told in whole percent from the left and the top", () => {
  assert.equal(describeSpot([6200, 3000]), "62% from left, 30% from top");
  assert.equal(describeSpot([0, 10_000]), "0% from left, 100% from top");
  assert.equal(describeSpot([6249, 3050]), "62% from left, 31% from top");
  // A key tells where the middle of its circle is.
  assert.equal(describeSpot(wide), "50% from left, 50% from top");
  assert.equal(describeSpot([]), "");
});

test("the picture has words for those who cannot see it", () => {
  assert.equal(
    describeArea({
      area: wide,
      marks: [
        [100, 200],
        [300, 400],
      ],
    }),
    "The right spot is 50% from left, 50% from top. 2 marks.",
  );
  assert.equal(
    describeArea({ area: wide, marks: [[100, 200]] }),
    "The right spot is 50% from left, 50% from top. 1 mark.",
  );
  assert.equal(
    describeArea({ area: wide, mine: [6200, 3000] }),
    "The right spot is 50% from left, 50% from top. Your mark is 62% from left, 30% from top.",
  );
  // Before the answer is out there is no area to tell.
  assert.equal(
    describeArea({ area: [], mine: [6200, 3000] }),
    "Your mark is 62% from left, 30% from top.",
  );
  assert.equal(describeArea({}), "");
});

// How the rest of the app treats a question of this type.

const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const other = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
const spot = (patch: Partial<Question> = {}): Question => ({
  type: "spot",
  prompt: "Where is Lisbon?",
  image,
  options: [],
  correct: wide,
  seconds: 20,
  ...patch,
});
const quiz = (...questions: Question[]): Quiz => ({
  id: "a",
  title: "Maps",
  theme: "#005050",
  music: false,
  questions,
});
const hit = [5600, 6600];
const miss = [5601, 6600];

test("a mark in the circle earns what any right answer does, and one beside it nothing", () => {
  assert.equal(points(spot(), hit, 1), 1000);
  assert.equal(points(spot(), hit, 0.5), 750);
  assert.equal(points(spot(), hit, 0), 500);
  assert.equal(points(spot(), miss, 1), 0);
  assert.equal(points(spot({ golden: true }), hit, 1), 2000);
  assert.equal(points(spot({ golden: true }), miss, 1), 0);
  assert.equal(worth(spot({ golden: true })), 2);
  assert.equal(isScored(spot()), true);
  assert.equal(awardsPoints(spot()), true);
  assert.equal(isLiveOnly(spot()), false);
});

test("a game takes positions only, and never the key itself as an answer", () => {
  assert.equal(valid(spot(), hit), true);
  assert.equal(valid(spot(), [0, 10_000]), true);
  // What a phone gets has no key, and still takes the same answers.
  assert.equal(valid(withoutAnswer(spot()), hit), true);
  for (const answer of [
    [-1, 0],
    [10_001, 0],
    [0.5, 0],
    [NaN, 0],
    [0],
    [],
    wide,
    "50% from left",
    "",
    undefined,
    null,
    ["1", "2"],
  ])
    assert.equal(valid(spot(), answer), false, JSON.stringify(answer));
  assert.equal(points(spot(), wide, 1), 0);
  assert.equal(points(spot({ correct: [] }), hit, 1), 0);
});

test("positions stay out of the other types", () => {
  const choice = { ...spot(), type: "single" as const, options: [] };
  assert.equal(valid(choice, hit), false);
  const rated = { ...choice, type: "rating" as const };
  assert.equal(valid(rated, [5000]), false);
});

test("nothing that leaves the host before the reveal tells where the circle is", () => {
  const sent = JSON.stringify(withoutAnswer(spot()));
  assert.deepEqual(JSON.parse(sent), { ...spot(), correct: [] });
  assert.doesNotMatch(sent, /5000|1000/);
});

test("a saved quiz keeps the circle, also through an export and an import", () => {
  const saved = validate(quiz(spot({ golden: true })));
  assert.deepEqual(saved, quiz(spot({ golden: true })));
  const file = JSON.parse(JSON.stringify(saved));
  assert.deepEqual(validate(file, { fromFile: true }), saved);
  for (const key of [[0, 0, 500, 1, 10_000], tall, square])
    assert.deepEqual(
      validate(quiz(spot({ correct: key }))).questions[0].correct,
      key,
    );
});

test("a quiz needs a photo and a whole circle to be saved", () => {
  const save = (patch: Partial<Question>) => () => validate(quiz(spot(patch)));
  assert.throws(save({ image: undefined }), /Question 1 · Add a photo/);
  for (const correct of [
    [],
    [5000, 5000],
    [5000, 5000, 499, 10_000, 5000],
    [5000, 5000, 1000, 9000, 5000],
  ])
    assert.throws(save({ correct }), /Question 1 · Place the circle/);
  assert.throws(save({ correct: "Lisbon" }), /Question 1 · Place the circle/);
  for (const correct of [
    [10_001, 5000, 1000, 10_000, 5000],
    [-1, 5000, 1000, 10_000, 5000],
    [0.5, 5000, 1000, 10_000, 5000],
  ])
    assert.throws(save({ correct }));
  assert.throws(save({ options: [{ text: "Here" }] }), /Unexpected choices/);
});

test("the numbers of a circle do not make other keys valid", () => {
  const key = (type: Question["type"], correct: number[]) => () =>
    validate(
      quiz({
        ...blank(type),
        prompt: "Which?",
        options: [{ text: "A" }, { text: "B" }],
        correct,
      }),
    );
  for (const type of ["single", "multi", "order", "poll"] as const)
    for (const correct of [[2], [6], [5000], [5000, 1]])
      assert.throws(key(type, correct), /Check the correct answers/, type);
});

test("the step-by-step photo is left out, because nobody can point at a blur", () => {
  const saved = validate(quiz(spot({ stepPhoto: true })));
  assert.equal("stepPhoto" in saved.questions[0], false);
  const other = validate(
    quiz({ ...spot({ stepPhoto: true }), type: "text", correct: "Lisbon" }),
  );
  assert.equal(other.questions[0].stepPhoto, true);
});

test("the editor points at what is missing, the photo first", () => {
  const issue = (patch: Partial<Question>) =>
    firstDraftIssue(quiz(spot(), spot(patch)));
  assert.equal(issue({}), undefined);
  assert.deepEqual(issue({ image: undefined, correct: [] }), {
    index: 1,
    field: "photo",
    message: "Question 2 · Add a photo to point at.",
  });
  assert.deepEqual(issue({ correct: [] }), {
    index: 1,
    field: "correct",
    message: "Question 2 · Place the circle on the photo.",
  });
});

test("a new question has no circle, and other types never leave one behind", () => {
  assert.deepEqual(blank("spot"), {
    type: "spot",
    prompt: "",
    options: [],
    correct: [],
    seconds: 20,
  });
  assert.equal(isUntouched([blank("spot")]), true);
  assert.equal(isUntouched([{ ...blank("spot"), image }]), false);
  const choice = { ...spot(), type: "single" as const, correct: [0] };
  assert.deepEqual(changeQuestionType(choice, "spot"), spot({ correct: [] }));
  const back = changeQuestionType(spot({ golden: true }), "single");
  assert.deepEqual(back.correct, [0]);
  assert.equal(back.image, image);
  assert.equal(back.golden, true);
  assert.deepEqual(changeQuestionType(spot(), "poll").correct, []);
  assert.equal(changeQuestionType(spot(), "text").correct, "");
});

test("going through the types and back keeps the circle on the same photo only", () => {
  const text = changeQuestionType(spot(), "text");
  assert.deepEqual(changeTypeAgain(text, "spot", [spot()]).correct, wide);
  const swapped = { ...text, image: other };
  assert.deepEqual(changeTypeAgain(swapped, "spot", [spot()]).correct, []);
  const newest = [spot({ correct: tall }), spot()];
  assert.deepEqual(changeTypeAgain(text, "spot", newest).correct, tall);
  assert.deepEqual(changeTypeAgain(text, "spot", []).correct, []);
  assert.deepEqual(changeTypeAgain(text, "poll", [spot()]).correct, []);
});

test("another photo takes the circle away, and the same one leaves it", () => {
  assert.deepEqual(changePhoto(spot(), other), {
    image: other,
    stepPhoto: undefined,
    correct: [],
  });
  assert.deepEqual(changePhoto(spot(), undefined).correct, []);
  assert.equal("correct" in changePhoto(spot(), image), false);
  // Other keys have nothing to do with the photo.
  const text = { ...spot(), type: "text" as const, correct: "Lisbon" };
  assert.deepEqual(changePhoto({ ...text, stepPhoto: true }, other), {
    image: other,
    stepPhoto: true,
  });
  assert.equal(changePhoto({ ...text, stepPhoto: true }).stepPhoto, undefined);
});

test("a copy of the question has a circle of its own", () => {
  const [first, copy] = copyQuestion([spot()], 0);
  assert.deepEqual(copy, first);
  assert.notEqual(copy.correct, first.correct);
});

test("mixing changes neither the photo nor the circle", () => {
  assert.deepEqual(mixOrdering(spot()), spot());
  for (let i = 0; i < 20; i++)
    assert.deepEqual(mixQuiz(quiz(spot())).questions, [spot()]);
});

test("practice counts a mark like any other answer, streaks included", () => {
  const questions = [spot(), spot({ golden: true }), spot()];
  const answers = [hit, hit, miss];
  assert.equal(practiceScore(questions, answers), 3000);
  assert.deepEqual(practiceFeedback(questions, answers, 1), {
    earned: 2000,
    streak: 2,
  });
  assert.deepEqual(practiceFeedback(questions, answers, 2), {
    earned: 0,
    streak: 0,
  });
});

const round = {
  question: spot(),
  participants: 3,
  results: [
    { name: "Ari", answer: [6200, 5000], points: 0, elapsedMs: 2500 },
    { name: "Bo", answer: hit, points: 900, elapsedMs: 4000 },
  ],
};

test("a report says who pointed where, in words", () => {
  assert.equal(answerText(spot(), hit), "56% from left, 66% from top");
  const { summary, answer, responses } = describeRound(round);
  assert.equal(summary, "2 votes · 1 correct · 1 wrong · 1 skipped");
  assert.equal(answer, "50% from left, 50% from top");
  assert.deepEqual(responses, [
    {
      text: "Ari · 62% from left, 50% from top · 0 pts · 2.50 s",
      fastest: false,
    },
    {
      text: "Bo · 56% from left, 66% from top · 900 pts · 4.00 s",
      fastest: true,
    },
  ]);
});

test("the CSV file has a position that a host understands", () => {
  const [, ari, bo] = answersCsv([round]).split("\r\n");
  assert.equal(
    ari,
    '"Where is Lisbon?","Ari","62% from left, 50% from top",0,2.5',
  );
  assert.equal(
    bo,
    '"Where is Lisbon?","Bo","56% from left, 66% from top",900,4',
  );
});
