import test from "node:test";
import assert from "node:assert/strict";
import { answerText, withoutAnswer } from "../src/answers.ts";
import {
  changeQuestionType,
  changeTypeAgain,
  firstDraftIssue,
  isUntouched,
} from "../src/draft.ts";
import {
  describePlacement,
  describeStep,
  isPlacing,
  leftToPlace,
  middle,
  pile,
  placements,
  stepAt,
} from "../src/ends.ts";
import { mixAnswers, mixOrdering } from "../src/mix.ts";
import { practiceFeedback, practiceScore } from "../src/practice.ts";
import { blank, validate } from "../src/quiz.ts";
import { describeRound } from "../src/report.ts";
import {
  awardsPoints,
  breakdown,
  hasKey,
  isLiveOnly,
  isNameless,
  isRanked,
  isScored,
  points,
  valid,
  wordCounts,
} from "../src/scoring.ts";
import { ownResults } from "../src/secrecy.ts";
import { answersCsv } from "../src/standings.ts";
import type { Kind, Question } from "../src/types.ts";
import { openHeadline, voteRule } from "../src/verdicts.ts";
import { item } from "./question.ts";

// Between two ends: a step from 0 to 10 for each thing.
const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const names: [string, string] = ["Beach", "Mountains"];
const ends = (...things: string[]): Question => ({
  type: "ends",
  prompt: "Where does it belong?",
  ends: names,
  options: things.map((text) => ({ text })),
  correct: [],
  seconds: 20,
});
const trio = () => ends("Swimming", "Hiking", "Reading");
const named = (name: string, answer: number[]) => ({ name, answer, points: 0 });
const votes = (...answers: number[][]) => answers.map((answer) => ({ answer }));

test("a step is told with the end that it leans to", () => {
  assert.deepEqual(
    [0, 3, 4, 5, 6, 8, 10].map((step) => describeStep(step, names)),
    [
      "0 of 10, towards Beach",
      "3 of 10, towards Beach",
      "4 of 10, towards Beach",
      "5 of 10, in the middle",
      "6 of 10, towards Mountains",
      "8 of 10, towards Mountains",
      "10 of 10, towards Mountains",
    ],
  );
});

test("an average has one decimal and leans to the side that it shows", () => {
  const say = (average: number) => describeStep(average, names);
  assert.equal(say(3.4), "3.4 of 10, towards Beach");
  assert.equal(say(20 / 3), "6.7 of 10, towards Mountains");
  // Nobody can see that this is not quite the middle.
  assert.equal(say(5.04), "5 of 10, in the middle");
  assert.equal(say(4.96), "5 of 10, in the middle");
  assert.equal(say(4.94), "4.9 of 10, towards Beach");
  assert.equal(say(5.06), "5.1 of 10, towards Mountains");
});

test("an answer has one whole step from 0 to 10 for each thing", () => {
  assert.equal(valid(trio(), [0, 10, 5]), true);
  // The same step twice is fine, unlike the same option twice.
  assert.equal(valid(trio(), [7, 7, 7]), true);
  assert.equal(valid(ends("One"), [10]), true);
  const holes: number[] = [];
  holes[2] = 3;
  for (const bad of [
    [],
    [1, 2],
    [1, 2, 3, 4],
    [1, 2, 11],
    [1, 2, -1],
    [1, 2, 0.5],
    [1, 2, NaN],
    [1, 2, null],
    [1, 2, "3"],
    ["1", "2", "3"],
    [1, 2, [3]],
    holes,
    "1,2,3",
    "123",
    { 0: 1, 1: 2, 2: 3, length: 3 },
    null,
    undefined,
    3,
  ])
    assert.equal(valid(trio(), bad), false, JSON.stringify(bad));
  assert.equal(isPlacing([], 0), false, "a question without things");
});

test("the room gets the average and the steps of every thing in the host's order", () => {
  const placed = placements(3, votes([0, 10, 4], [1, 10, 5], [2, 1, 5]));
  assert.deepEqual(
    placed.map(({ average }) => average),
    [1, 7, 14 / 3],
  );
  assert.deepEqual(
    placed.map(({ counts }) => counts),
    [
      [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0],
      [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 2],
      [0, 0, 0, 0, 1, 2, 0, 0, 0, 0, 0],
    ],
  );
  assert.deepEqual(placements(3, []), []);
});

test("for every size of a room, no answer is lost or counted twice", () => {
  for (let size = 1; size <= 100; size++) {
    const answers = Array.from({ length: size }, (_, i) => [
      (i * 7) % 11,
      (i * i) % 11,
    ]);
    for (const [thing, { average, counts }] of placements(
      2,
      votes(...answers),
    ).entries()) {
      assert.equal(
        counts.reduce((a, b) => a + b),
        size,
      );
      const sum = counts.reduce((all, n, step) => all + n * step, 0);
      assert.equal(average, sum / size);
      assert.equal(pile(counts, size).length, size);
      assert.equal(
        counts[3],
        answers.filter((answer) => answer[thing] === 3).length,
      );
    }
  }
});

const counted = (...at: [number, number][]) => {
  const list = Array<number>(11).fill(0);
  for (const [step, n] of at) list[step] = n;
  return list;
};

test("marks on one step stand side by side and then above each other", () => {
  // Three rows of three fill the height. Fewer leave it empty above them.
  assert.deepEqual(pile(counted([2, 1], [9, 5]), 5), [
    { step: 2, aside: 0, height: 0 },
    { step: 9, aside: -1, height: 0 },
    { step: 9, aside: 0, height: 0 },
    { step: 9, aside: 1, height: 0 },
    { step: 9, aside: -0.5, height: 0.5 },
    { step: 9, aside: 0.5, height: 0.5 },
  ]);
  const nine = pile(counted([4, 9]), 9);
  assert.deepEqual([...new Set(nine.map(({ height }) => height))], [0, 0.5, 1]);
});

test("a crowd overlaps instead of leaving the line, and its piles compare", () => {
  const crowd = pile(counted([0, 39], [10, 99]), 99);
  assert.equal(crowd.length, 138);
  assert.ok(crowd.every(({ height }) => height >= 0 && height <= 1));
  const top = (step: number) =>
    Math.max(...crowd.filter((m) => m.step === step).map((m) => m.height));
  assert.equal(top(10), 1);
  // 13 rows against 33.
  assert.equal(top(0), 12 / 32);
  assert.equal(new Set(crowd.map((mark) => JSON.stringify(mark))).size, 138);
  // Another line of the same question keeps the scale, although it has no pile.
  const calm = pile(counted([4, 9]), 99).map(({ height }) => height);
  assert.deepEqual([...new Set(calm)], [0, 1 / 32, 2 / 32]);
});

test("a split room cannot be taken for one that agrees on the middle", () => {
  const [split] = placements(1, votes([1], [1], [9], [9]));
  const [agreed] = placements(1, votes([5], [5], [5], [5]));
  assert.equal(split.average, agreed.average);
  assert.equal(
    describePlacement(split, names),
    "Average 5 of 10, in the middle. 2 marks at 1 and 2 at 9.",
  );
  assert.equal(
    describePlacement(agreed, names),
    "Average 5 of 10, in the middle. 4 marks at 5.",
  );
  const [three] = placements(1, votes([0], [3], [3], [10]));
  assert.equal(
    describePlacement(three, names, 3),
    "Average 4 of 10, towards Beach. 1 mark at 0, 2 at 3 and 1 at 10. Yours is at 3.",
  );
});

test("a tap means the step under the finger, and beyond the line its end", () => {
  // A line of 320 pixels with a grip of 20: the steps are 30 pixels apart.
  const at = (x: number) => stepAt(x, 320, 20);
  assert.deepEqual([10, 40, 160, 280, 310].map(at), [0, 1, 5, 9, 10]);
  assert.deepEqual([24, 26, 304].map(at), [0, 1, 10]);
  assert.deepEqual([-40, 0, 320, 900].map(at), [0, 0, 10, 10]);
  // A line that is not on the screen yet has no width.
  assert.equal(stepAt(5, 0, 20), middle);
});

test("a player hears how many things have no place yet", () => {
  assert.equal(leftToPlace([undefined, undefined]), "2 left to place");
  assert.equal(leftToPlace([undefined, 0]), "1 left to place");
  assert.equal(leftToPlace([5, 0]), "Everything has a place");
});

test("nobody is right or wrong, and nothing gives points", () => {
  const q = trio();
  for (const rule of [hasKey, isScored, awardsPoints, isLiveOnly, isNameless])
    assert.equal(rule(q), false, rule.name);
  assert.equal(isRanked(q), false);
  assert.equal(points({ ...q, golden: true }, [1, 2, 3], 1), 0);
  assert.equal(voteRule(q), undefined);
  assert.deepEqual(breakdown(q, [named("Ari", [2, 1, 0])], 3), {
    correct: 0,
    wrong: 0,
    skipped: 2,
  });
});

test("alone, a placing earns nothing and keeps the streak", () => {
  const questions = [item(2), trio(), item(2)];
  const answers = [[0], [0, 1, 2], [0]];
  assert.deepEqual(practiceFeedback(questions, answers, 1), { streak: 0 });
  assert.equal(practiceFeedback(questions, answers, 2).streak, 2);
  assert.equal(practiceScore(questions, answers), 2000);
});

const quizOf = (q: Question) => ({
  id: "a",
  title: "Ends",
  theme: "#005050",
  music: false,
  questions: [q],
});

test("a quiz keeps one to six things between two names, and no key", () => {
  assert.deepEqual(blank("ends").ends, ["", ""]);
  assert.deepEqual(blank("ends").correct, []);
  const pictured = { ...ends("One", ""), image };
  pictured.options[1].image = image;
  for (const q of [ends("One"), pictured, ends(..."ABCDEF")]) {
    const saved = JSON.parse(JSON.stringify(quizOf(q)));
    assert.deepEqual(validate(saved), quizOf(q));
  }
  const spaced = { ...ends("One"), ends: [" Beach ", "Mountains "] };
  assert.deepEqual(validate(quizOf(spaced as Question)).questions, [
    ends("One"),
  ]);
  const long = "x".repeat(60);
  const longest = { ...ends("One"), ends: [long, long] as [string, string] };
  assert.deepEqual(validate(quizOf(longest)).questions, [longest]);
  assert.ok(
    !("golden" in validate(quizOf({ ...trio(), golden: true })).questions[0]),
  );
});

test("a quiz refuses ends without names, and too few or too many things", () => {
  for (const [patch, problem] of [
    [{ ends: undefined }, /Name both ends/],
    [{ ends: ["Beach", " "] }, /Name both ends/],
    [{ ends: ["", "Mountains"] }, /Name both ends/],
    [{ ends: ["Beach"] }, /ends/],
    [{ ends: ["Beach", "Sea", "Mountains"] }, /ends/],
    [{ ends: ["Beach", "x".repeat(61)] }, /ends 2/],
    [{ options: [] }, /Enter 1–6 things/],
    [{ options: [{ text: " " }] }, /Enter 1–6 things/],
    [{ options: Array(7).fill({ text: "One" }) }, /options/],
    [{ correct: [0] }, /Check the correct answers/],
    [{ correct: [0, 1, 2] }, /Check the correct answers/],
  ] as const)
    assert.throws(
      () => validate(quizOf({ ...trio(), ...patch } as unknown as Question)),
      problem,
      JSON.stringify(patch),
    );
});

test("only this type keeps names for its ends", () => {
  const poll = { ...item(2, "poll", []), image: undefined, ends: names };
  poll.options.forEach((option) => delete option.image);
  assert.ok(!("ends" in validate(quizOf(poll)).questions[0]));
});

test("the editor points to a missing end first, then to a thing without words", () => {
  const issue = (patch: Partial<Question>) => {
    const { field, message } = firstDraftIssue(
      quizOf({ ...ends("One", "Two"), ...patch }),
    )!;
    return [field, message];
  };
  const options = [{ text: "One" }, { text: "" }];
  assert.deepEqual(issue({ ends: undefined, options }), [
    "end-0",
    "Question 1 · Name the left end.",
  ]);
  assert.deepEqual(issue({ ends: ["Beach", " "], options }), [
    "end-1",
    "Question 1 · Name the right end.",
  ]);
  assert.deepEqual(issue({ options }), [
    "option-1",
    "Question 1 · Add text or a photo to thing 2.",
  ]);
  assert.equal(firstDraftIssue(quizOf(trio())), undefined);
});

test("a new draft with a name for an end is not empty", () => {
  assert.equal(isUntouched([blank("ends")]), true);
  assert.equal(isUntouched([{ ...blank("ends"), ends: ["", "Sea"] }]), false);
});

test("a poll and two ends can take over each other's options", () => {
  const options = [{ text: "Popcorn", image }, { text: "Crisps" }];
  const start: Question = { ...blank("poll"), prompt: "Which?", options };
  const through = (...types: Kind[]) =>
    types.reduce((q, type) => changeQuestionType(q, type), start);
  assert.deepEqual(through("ends"), {
    ...start,
    type: "ends",
    ends: ["", ""],
  });
  assert.deepEqual(through("ends", "poll"), start);
  assert.deepEqual(through("ends", "order").correct, [0, 1]);
  for (const type of ["single", "multi"] as const)
    assert.deepEqual(through("ends", type).correct, []);
});

test("one thing gets a second answer where two are needed, and loses it again", () => {
  const one = ends("Popcorn");
  for (const type of ["poll", "single", "favorites"] as const) {
    const two = changeQuestionType(one, type);
    assert.deepEqual(two.options, [{ text: "Popcorn" }, { text: "" }], type);
    assert.deepEqual(two.correct, [], type);
    assert.deepEqual(changeQuestionType(two, "ends").options, one.options);
  }
  assert.deepEqual(changeQuestionType(one, "order").correct, [0, 1]);
  assert.deepEqual(changeQuestionType(blank(), "ends"), blank("ends"));
  assert.deepEqual(one, ends("Popcorn"), "the question before stays");
});

test("going through the types brings the names of the ends back", () => {
  const before = trio();
  const text = changeTypeAgain(before, "text", []);
  assert.ok(!("ends" in text));
  assert.deepEqual(changeTypeAgain(text, "ends", [before]), before);
  const poll = changeTypeAgain(before, "poll", []);
  assert.deepEqual(changeTypeAgain(poll, "ends", [before]), before);
  // Without an earlier version there is nothing to bring back.
  assert.deepEqual(changeTypeAgain(poll, "ends", []).ends, ["", ""]);
});

test("things stay in the host's order unless all answers are mixed, and the ends never move", () => {
  const q = trio();
  const last = (max: number) => max - 1;
  const first = () => 0;
  for (const random of [first, last])
    assert.deepEqual(mixOrdering(q, random), q);
  const mixed = mixAnswers(q, first);
  assert.notDeepEqual(mixed.options, q.options);
  assert.deepEqual(
    mixed.options.toSorted((a, b) => a.text.localeCompare(b.text)),
    q.options.toSorted((a, b) => a.text.localeCompare(b.text)),
  );
  for (const random of [first, last])
    assert.deepEqual(mixAnswers(q, random).ends, names);
});

test("an answer names every thing, also in the report and the CSV file", () => {
  const q = ends("=Swimming", "", "Reading");
  q.options[1].image = image;
  const said =
    "=Swimming: 3 of 10, towards Beach · Picture B: 5 of 10, in the middle · Reading: 10 of 10, towards Mountains";
  assert.equal(answerText(q, [3, 5, 10]), said);
  // Flashcards and practice ask for the text of an answer that is not there.
  assert.equal(answerText(q, []), "");
  const results = [named("Ari", [3, 5, 10])];
  const view = describeRound({ question: q, results, participants: 3 });
  assert.equal(view.summary, "1 vote · 2 skipped");
  assert.equal(view.answer, undefined);
  assert.deepEqual(
    view.responses.map(({ text }) => text),
    ["Ari · " + said],
  );
  assert.deepEqual(answersCsv([{ question: q, results }]).split("\r\n"), [
    "\uFEFFQuestion,Player,Answer,Points,Seconds",
    `"Where does it belong?","Ari","'${said}",,`,
    "",
  ]);
});

test("steps are never counted as votes, words or a favorite", () => {
  const q = trio();
  const results = [named("Ari", [0, 0, 1]), named("Bo", [0, 2, 1])];
  assert.deepEqual(wordCounts(results), []);
  assert.equal(openHeadline(q, results), "Here is where you stand!");
  assert.equal(openHeadline(q, []), "No votes this time");
});

test("phones learn nobody else's steps while the standings are secret", () => {
  const mine = named("Bo", [1, 0, 3]);
  const others = [named("Ari", [9, 0, 2]), named("Cleo", [0, 1, 10])];
  const seen = ownResults([others[0], mine, others[1]], mine);
  assert.deepEqual(
    seen.map(({ name }) => name),
    ["Bo", undefined, undefined],
  );
  assert.deepEqual(placements(3, seen), placements(3, [mine, ...others]));
  assert.deepEqual(withoutAnswer(trio()), trio());
});
