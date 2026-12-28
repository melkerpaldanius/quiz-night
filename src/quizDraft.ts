import { maxAnswers } from "./answers.ts";
import { traitsOf } from "./kinds.ts";
import { spreadsheetRows, type Row } from "./spreadsheet.ts";
import type { Key, Kind, Question, Quiz } from "./types.ts";

// What hosts call each type, in the editor and in the README.
export const kindNames: Record<Kind, string> = {
  single: "Single choice",
  multi: "Multiple select",
  boolean: "True or false",
  picture: "Picture choice",
  poll: "Poll",
  anonymous: "Anonymous poll",
  popular: "Popular vote",
  favorites: "Favorites in order",
  ends: "Between two ends",
  text: "Text",
  number: "Number",
  order: "Ordering",
  rating: "Rating",
  ratings: "Rate several things",
  cloud: "Word cloud",
  open: "Open answers",
  spot: "Find the spot",
  title: "Title card",
};

export const hasChoiceKey = (type: Kind) => traitsOf(type).key === "choices";

// How many answers a question with answers needs. One thing can stand alone
// between two ends.
export const fewestAnswers = (type: Kind) => (type === "ends" ? 1 : 2);

// What a new question marks as right, until a host changes it.
function firstKey(type: Kind): Key {
  const { key } = traitsOf(type);
  switch (key) {
    case "choices":
      return [0];
    case "order":
      return [0, 1];
    case "text":
      return "";
    // There is no place on a photo to start from.
    case "spot":
    case null:
      return [];
    default:
      return key satisfies never;
  }
}

export function blank(type: Kind = "single"): Question {
  const values =
    type === "boolean"
      ? ["True", "False"]
      : Array<string>(traitsOf(type).options ? fewestAnswers(type) : 0).fill(
          "",
        );
  return {
    type,
    prompt: "",
    ...(type === "ends" && { ends: ["", ""] }),
    options: values.map((text) => ({ text })),
    seconds: 20,
    correct: firstKey(type),
  };
}

const isTooLong = (prompt: string, options: { text: string }[]) =>
  prompt.length > 300 || options.some((o) => o.text.length > 120);

// Answers with a star before each correct one, as in both paste formats.
function readAnswers(lines: string[]) {
  const correct: number[] = [];
  const options = lines.map((line, i) => {
    if (line.startsWith("*")) correct.push(i);
    return { text: line.replace(/^\*\s*/, "") };
  });
  return { options, correct };
}

const pasted = (prompt: string, answers: ReturnType<typeof readAnswers>) => ({
  ...blank(answers.correct.length > 1 ? "multi" : "single"),
  prompt,
  ...answers,
});

function rowProblem({ cells: [prompt, ...cells] }: Row) {
  const { options, correct } = readAnswers(cells);
  return !prompt
    ? "needs a question in the first cell."
    : options.length < 2 || options.length > maxAnswers
      ? "needs two to six answers after the question."
      : options.some((o) => !o.text)
        ? "has an empty cell between its answers."
        : !correct.length
          ? "needs * before each correct answer."
          : isTooLong(prompt, options)
            ? "is too long. Use up to 300 characters for the question and 120 per answer."
            : undefined;
}

function questionFromRow(row: Row): Question {
  const problem = rowProblem(row);
  if (problem) throw Error(`Row ${row.number} ${problem}`);
  const [prompt, ...cells] = row.cells;
  return pasted(prompt, readAnswers(cells));
}

export type PasteFormat = "text" | "spreadsheet";

export class AmbiguousPaste extends Error {
  constructor() {
    super("This paste fits both formats. Choose how to insert it.");
  }
}

export function parsePaste(source: string, format?: PasteFormat): Question[] {
  if (format === "text") return parseBlocks(source);
  const rows = spreadsheetRows(source);
  if (format === "spreadsheet") {
    if (!rows.length) throw Error("Paste rows with tabs between cells.");
    return rows.map(questionFromRow);
  }

  const whole = rows.filter((row) => !rowProblem(row)).length;
  // Rows with an empty first cell beside rows with several cells are a table,
  // too. As text, one question would swallow the answers of the next.
  const several = (row?: Row) =>
    (row?.cells.filter((text) => text).length ?? 0) > 1;
  if (rows.some(({ offset }) => offset) && rows.some((row) => several(row)))
    return rows.map(questionFromRow);
  let blocks;
  try {
    blocks = parseBlocks(source);
  } catch (problem) {
    if ((whole && whole * 2 >= rows.length) || several(rows[0]))
      return rows.map(questionFromRow);
    throw problem;
  }

  // A quoted spreadsheet cell can contain newlines that also form a valid
  // question block. Leave the choice to the host when both readings work.
  if (whole && whole === rows.length) throw new AmbiguousPaste();
  return blocks;
}

function parseBlocks(source: string): Question[] {
  return source
    .trim()
    .split(/\r?\n\s*\r?\n/)
    .map((group, i) => {
      const [prompt, ...lines] = group.split(/\r?\n/).map((s) => s.trim());
      const answers = readAnswers(lines);
      const { options, correct } = answers;
      if (isTooLong(prompt, options))
        throw Error(
          "Question " +
            (i + 1) +
            " is too long. Use up to 300 characters for the question and 120 per answer.",
        );
      if (
        !prompt ||
        options.length < 2 ||
        options.length > maxAnswers ||
        !correct.length ||
        options.some((o) => !o.text)
      )
        throw Error(
          "Question " +
            (i + 1) +
            " needs a prompt, 2–6 choices and * before each correct answer.",
        );
      return pasted(prompt, answers);
    });
}

export function checkSize(quiz: Quiz) {
  if (new TextEncoder().encode(JSON.stringify(quiz)).length > 8_000_000)
    throw Error(
      "Quiz too large. Use fewer photos or sound clips (8 MB per quiz).",
    );
}
