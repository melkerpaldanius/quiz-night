import test from "node:test";
import assert from "node:assert/strict";
import { parsePaste, validate } from "../src/quiz.ts";

const rows = (...lines: string[][]) =>
  lines.map((cells) => cells.join("\t")).join("\r\n");
const short = (source: string, format?: Parameters<typeof parsePaste>[1]) =>
  parsePaste(source, format).map(({ type, prompt, options, correct }) => [
    type,
    prompt,
    options.map(({ text }) => text),
    correct,
  ]);

test("rows from a spreadsheet become questions with two to six answers", () => {
  const source = rows(
    ["Capital of France?", "* Paris", "London", "", ""],
    ["Which are even?", "*2", "3", "* 4", "5"],
    ["Is water wet?", "No", "*Yes"],
    ["Last letter?", "A", "B", "C", "D", "E", "*F"],
  );
  const expected = [
    ["single", "Capital of France?", ["Paris", "London"], [0]],
    ["multi", "Which are even?", ["2", "3", "4", "5"], [0, 2]],
    ["single", "Is water wet?", ["No", "Yes"], [1]],
    ["single", "Last letter?", ["A", "B", "C", "D", "E", "F"], [5]],
  ];
  assert.deepEqual(short(source), expected);
  assert.deepEqual(short(source.replaceAll("\r\n", "\n") + "\n"), expected);
  const quiz = { id: "a", title: "A", theme: "#005050", music: false };
  assert.ok(validate({ ...quiz, questions: parsePaste(source) }));
});

test("quoted cells keep their quotes and lose their line breaks", () => {
  const source = rows(
    ['"Who said\r\n""To be, or not to be""?"', '"* Ham\nlet"', "Macbeth"],
    ['"Fish" is what?', "*Food", '"A ""band"""'],
  );
  const expected = [
    ["single", 'Who said "To be, or not to be"?', ["Ham let", "Macbeth"], [0]],
    ["single", '"Fish" is what?', ["Food", 'A "band"'], [0]],
  ];
  assert.deepEqual(short(source), expected);
  assert.deepEqual(short(source.replaceAll("\r\n", "\n")), expected);
});

test("empty rows are skipped and still count, so the number matches the spreadsheet", () => {
  const good = ["Capital of France?", "*Paris", "London"];
  assert.equal(parsePaste(rows(good, ["", "", ""], good, [""])).length, 2);
  assert.throws(
    () => parsePaste(rows(good, ["", ""], ["Why?", "*A"])),
    /Row 3/,
  );
});

test("a faulty row says its number and what is wrong", () => {
  const good = ["Capital of France?", "*Paris", "London"];
  for (const [row, problem] of [
    [["Why?", "*A"], /two to six answers/],
    [["Why?"], /two to six answers/],
    [["Why?", "*A", "B", "C", "D", "E", "F", "G"], /two to six answers/],
    [["Why?", "A", "B"], /\* before each correct answer/],
    [["", "*A", "B"], /question in the first cell/],
    [["", "A", "*B"], /question in the first cell/],
    [["Why?", "*A", "", "B"], /empty cell/],
    [["Why?", "*", "B"], /empty cell/],
    [["Q".repeat(301), "*A", "B"], /too long/],
    [["Why?", "*" + "A".repeat(121), "B"], /too long/],
  ] as [string[], RegExp][]) {
    assert.throws(() => parsePaste(rows(good, row)), problem, row.join("|"));
    assert.throws(() => parsePaste(rows(good, row)), /^Error: Row 2 /);
  }
  // A row without its question must not read as a line of the text format.
  assert.throws(
    () => parsePaste(rows(good, ["", "*A", "B"], good)),
    /^Error: Row 2 needs a question/,
  );
  const limit = ["Q".repeat(300), "*" + "A".repeat(120), "B"];
  assert.equal(parsePaste(rows(limit)).length, 1);
});

test("answers below each other in a table are refused, not merged into a wrong question", () => {
  for (const source of [
    rows(["Capital of France?", "London"], ["", "* Paris"], ["", "Rome"]),
    rows(
      ["Capital of France?", "London"],
      ["", "* Paris"],
      ["Capital of Italy?", "Milan"],
      ["", "* Rome"],
    ),
    rows(
      ["Capital of France?", "Paris", "London"],
      ["", "* Rome", "Milan"],
      ["Capital of Spain?", "Madrid", "Seville"],
    ),
  ])
    assert.throws(() => parsePaste(source), /^Error: Row 1 needs/);
});

test("the text format is unchanged, also with tabs or quotes inside a line", () => {
  for (const source of [
    "Capital of France?\n* Paris\nLondon",
    "Capital of France?\n\t* Paris\n\tLondon",
    "\tCapital of France?\n* Paris\nLondon\t",
  ])
    assert.deepEqual(short(source), [
      ["single", "Capital of France?", ["Paris", "London"], [0]],
    ]);
  // A line can even look like a whole row, as long as the text makes sense.
  for (const prompt of ["Which\tone?", "Which\t*one\tis it?"])
    assert.deepEqual(short(prompt + "\n* This\nThat"), [
      ["single", prompt, ["This", "That"], [0]],
    ]);
  assert.deepEqual(short('"Fish" is what?\n* Food\n"A\tband"'), [
    ["single", '"Fish" is what?', ["Food", '"A\tband"'], [0]],
  ]);
  // Empty quotes at the start of a line are text. A spreadsheet leaves an empty
  // cell without any.
  assert.deepEqual(short('Which\tone?\n* This\n""\tThat'), [
    ["single", "Which\tone?", ["This", '""\tThat'], [0]],
  ]);
  assert.throws(() => parsePaste("Why?\nA\nB"), /^Error: Question 1 needs/);
});

test("a loose quote and a tab do not join separate plain-text questions", () => {
  const pasted = ['"', "* a", "a", "", "a", '"\t*a\ta', "* a"].join("\n");
  assert.deepEqual(short(pasted), [
    ["single", '"', ["a", "a"], [0]],
    ["single", "a", ['"\t*a\ta', "a"], [1]],
  ]);
});

test("a cell full of spaces does not hold up the paste", () => {
  const spaces = " ".repeat(50_000);
  const source = rows([spaces + "Capital of France?", "* Paris", "London"]);
  const start = performance.now();
  assert.deepEqual(short(source), [
    ["single", "Capital of France?", ["Paris", "London"], [0]],
  ]);
  // It takes less than a millisecond. Trying again from every space takes
  // seconds, and the page stands still meanwhile.
  assert.ok(performance.now() - start < 500);
});

test("the lines of a cell are joined by one space, also around empty ones", () => {
  const cell = '" Capital \r\n \r\n\u00a0of\n\n\n France? \n"';
  assert.deepEqual(short(rows([cell, "* Paris", "London"])), [
    ["single", "Capital of France?", ["Paris", "London"], [0]],
  ]);
});

test("format choice preserves every word when the same paste fits both formats", () => {
  const source = 'a\ta\t"\n* a\n"';
  for (const paste of [source, source.replaceAll("\n", "\r\n")]) {
    assert.throws(() => parsePaste(paste), /fits both formats/);
    assert.deepEqual(short(paste, "text"), [
      ["single", 'a\ta\t"', ["a", '"'], [0]],
    ]);
    assert.deepEqual(short(paste, "spreadsheet"), [
      ["single", "a", ["a", "a"], [1]],
    ]);
  }
});

test("a copied multiline spreadsheet answer can contain several lines of instructions", () => {
  const source = rows([
    "Which notice mentions evacuation?",
    "All entrances remain open",
    '"\n* Exit by the stairs\nThe lifts are closed\n"',
  ]);
  assert.throws(() => parsePaste(source), /fits both formats/);
  assert.deepEqual(short(source, "spreadsheet"), [
    [
      "single",
      "Which notice mentions evacuation?",
      ["All entrances remain open", "Exit by the stairs The lifts are closed"],
      [1],
    ],
  ]);
  assert.deepEqual(short(source, "text"), [
    [
      "single",
      'Which notice mentions evacuation?\tAll entrances remain open\t"',
      ["Exit by the stairs", "The lifts are closed", '"'],
      [0],
    ],
  ]);
});

test("a tab and loose quote stay in an unambiguous text paste with multiple blocks", () => {
  const source = 'a\ta\t"\r\n* a\r\n"\r\n\r\nSecond?\r\n* yes\r\nno';
  assert.deepEqual(short(source), [
    ["single", 'a\ta\t"', ["a", '"'], [0]],
    ["single", "Second?", ["yes", "no"], [0]],
  ]);
});

test("commas and quotes stay literal in blocks and spreadsheet cells", () => {
  assert.deepEqual(short('Choose, please?\n* "yes, indeed"\nno, thanks'), [
    ["single", "Choose, please?", ['"yes, indeed"', "no, thanks"], [0]],
  ]);
  assert.deepEqual(short('Choose, please?\t* "yes, indeed"\tno, thanks'), [
    ["single", "Choose, please?", ['"yes, indeed"', "no, thanks"], [0]],
  ]);
  assert.throws(() => parsePaste("Question,*Yes,No"), /Question 1 needs/);
});
