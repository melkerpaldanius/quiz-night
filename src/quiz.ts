import { maxAnswers, maxSpellings, otherSpellings } from "./answers.ts";
import { isCard, nameAt } from "./cards.ts";
import { isClosest } from "./closest.ts";
import { downloadFile } from "./download.ts";
import { maxEnd } from "./ends.ts";
import { isEmptyMeme, memeMotions } from "./meme.ts";
import { tuneNames, type Tune } from "./music.ts";
import {
  awardsPoints,
  hasKey,
  normalizeNumberKey,
  validKey,
} from "./scoring.ts";
import { full } from "./spot.ts";
import { spreadsheetRows, type Row } from "./spreadsheet.ts";
import { maxWords, wordLimit } from "./words.ts";
import * as z from "zod";
import {
  kinds,
  type Question,
  type Quiz,
  type Kind,
  type Motion,
} from "./types.ts";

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
  cloud: "Word cloud",
  open: "Open answers",
  spot: "Find the spot",
  title: "Title card",
};

export function hasChoiceKey(type: Kind) {
  return ["single", "multi", "picture", "boolean"].includes(type);
}

// How many answers a question with answers needs. One thing can stand alone
// between two ends.
export const fewestAnswers = (type: Kind) => (type === "ends" ? 1 : 2);

export function blank(type: Kind = "single"): Question {
  const values =
    type === "boolean"
      ? ["True", "False"]
      : ["text", "number", "rating", "cloud", "open", "spot", "title"].includes(
            type,
          )
        ? []
        : Array<string>(fewestAnswers(type)).fill("");
  return {
    type,
    prompt: "",
    ...(type === "ends" && { ends: ["", ""] }),
    options: values.map((text) => ({ text })),
    seconds: 20,
    correct:
      type === "text" || type === "number"
        ? ""
        : type === "order"
          ? [0, 1]
          : hasChoiceKey(type)
            ? [0]
            : [],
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

// A paste with tabs can be either format. Keep valid blocks when only some
// rows look like questions, and report row errors when a table is more likely.
export function parsePaste(source: string): Question[] {
  const rows = spreadsheetRows(source);
  const whole = rows.filter((row) => !rowProblem(row)).length;
  if (whole && whole === rows.length) return rows.map(questionFromRow);
  // Rows with an empty first cell beside rows with several cells are a table,
  // too. As text, one question would swallow the answers of the next.
  const several = (row?: Row) =>
    (row?.cells.filter((text) => text).length ?? 0) > 1;
  if (rows.some(({ offset }) => offset) && rows.some((row) => several(row)))
    return rows.map(questionFromRow);
  try {
    return parseBlocks(source);
  } catch (problem) {
    if ((whole && whole * 2 >= rows.length) || several(rows[0]))
      return rows.map(questionFromRow);
    throw problem;
  }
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

const digits =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// The last base64 digit before "=" has bits that no byte uses. A decoder skips
// them and an encoder writes zeros, so other values would come back from
// storage as a different text and look like an edit on another device.
function usualEncoding(image: string) {
  const padding = image.endsWith("==") ? 2 : image.endsWith("=") ? 1 : 0;
  if (!padding) return image;
  const last = image.length - padding - 1;
  const digit = digits.indexOf(image[last]);
  const used = digit - (digit % (padding === 2 ? 16 : 4));
  return image.slice(0, last) + digits[used] + "=".repeat(padding);
}

const image = z
  .string()
  .max(2000000)
  .regex(/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/)
  .refine((value) => {
    const [prefix, data] = value.split(",");
    if (!data || data.length % 4) return false;
    if (prefix === "data:image/jpeg;base64") return data.startsWith("/9j/");
    if (prefix === "data:image/png;base64")
      return data.startsWith("iVBORw0KGgo");
    if (prefix === "data:image/webp;base64") return data.startsWith("UklGR");
    return data.startsWith("R0lGOD");
  }, "Unsupported photo data")
  .transform(usualEncoding)
  .optional();
const end = z.string().trim().max(maxEnd);
const meme = z.object({
  image,
  text: z.string().trim().max(120),
  motion: z.enum(Object.keys(memeMotions) as Motion[]),
});
const schema = z.object({
  id: z.string().max(100),
  title: z.string().trim().min(1).max(100),
  theme: z.string().regex(/^#[0-9a-f]{6}$/i),
  music: z.boolean(),
  tune: z.enum(Object.keys(tuneNames) as Tune[]).optional(),
  samePoints: z.boolean().optional(),
  secret: z.boolean().optional(),
  image,
  questions: z
    .array(
      z.object({
        type: z.enum([...kinds, "title"]),
        prompt: z.string().trim().min(1).max(300),
        text: z.string().trim().max(300).optional(),
        image,
        stepPhoto: z.boolean().optional(),
        options: z
          .array(z.object({ text: z.string().trim().max(120), image }))
          .max(maxAnswers),
        correct: z.union([
          // Places of answers, or the numbers of a circle. The key of each
          // type is checked below.
          z.array(z.number().int().min(0).max(full)).max(maxAnswers),
          z.string().trim().min(1).max(180),
        ]),
        accept: z.array(z.string().trim().max(180)).optional(),
        closest: z.boolean().optional(),
        ends: z.tuple([end, end]).optional(),
        named: z.boolean().optional(),
        golden: z.boolean().optional(),
        words: z.number().int().min(1).max(maxWords).optional(),
        seconds: z.number().int().min(5).max(300),
        meme: meme.optional(),
      }),
    )
    .min(1)
    .max(100),
});

// Settings that a question does not use are no mistake. Leave them out, so that
// they cannot surprise anyone after a change of type.
function dropUnused(q: Question) {
  if (isCard(q)) {
    delete q.meme;
    delete q.stepPhoto;
  } else delete q.text;
  if (!q.text) delete q.text;
  if (q.meme && isEmptyMeme(q.meme)) delete q.meme;
  if (q.accept) q.accept = q.type === "text" ? otherSpellings(q) : [];
  if (!q.accept?.length) delete q.accept;
  if (!isClosest(q)) delete q.closest;
  if (q.type !== "ends") delete q.ends;
  if (wordLimit(q) === 1) delete q.words;
  if (!q.named || q.type !== "open") delete q.named;
  if (!q.golden || !awardsPoints(q)) delete q.golden;
  // Nobody can point at something in a blur.
  if (q.type === "spot") delete q.stepPhoto;
}

export function checkSize(quiz: Quiz) {
  if (new TextEncoder().encode(JSON.stringify(quiz)).length > 8_000_000)
    throw Error("Quiz too large. Use fewer photos (8 MB per quiz).");
}

export function validate(raw: unknown, { fromFile = false } = {}): Quiz {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue.path
      .map((part) => (typeof part === "number" ? part + 1 : part))
      .join(" ");
    throw Error(path + " · " + issue.message);
  }
  const quiz = result.data;
  if (!quiz.music || !quiz.tune || quiz.tune === "owl") delete quiz.tune;
  if (!quiz.samePoints) delete quiz.samePoints;
  if (!quiz.secret) delete quiz.secret;
  checkSize(quiz);
  quiz.questions.forEach((q, i) => {
    if (fromFile && q.type === "number" && typeof q.correct === "string")
      q.correct = normalizeNumberKey(q.correct);
    const { type, options, correct } = q;
    function fail(msg: string): never {
      throw Error(nameAt(quiz.questions, i) + " · " + msg);
    }
    dropUnused(q);
    if (q.meme && !q.meme.image) fail("Add a photo to the meme.");
    if (type === "spot" && !q.image) fail("Add a photo to point at.");
    if (type === "ends" && !(q.ends?.[0] && q.ends[1])) fail("Name both ends.");
    if (q.accept && q.accept.length > maxSpellings)
      fail(`Accept up to ${maxSpellings} other spellings.`);
    const n = options.length;
    if (blank(type).options.length) {
      const least = fewestAnswers(type);
      const what = type === "ends" ? "things" : "answers";
      if (n < least || options.some((o) => !o.text && !o.image))
        fail(`Enter ${least}–6 ${what}. Each needs text or a photo.`);
      if (
        type === "boolean" &&
        (n !== 2 || options[0].text !== "True" || options[1].text !== "False")
      )
        fail("Use True and False.");
      if (type === "picture" && options.some((o) => !o.image))
        fail("Add a photo to each answer.");
    } else if (n) fail("Unexpected choices.");
    if (hasKey(q) ? !validKey(q) : correct.length !== 0)
      fail(
        type === "number"
          ? "Enter a decimal number, for example 1.25."
          : type === "spot"
            ? "Place the circle on the photo."
            : type === "title"
              ? "A title card has no answer."
              : "Check the correct answers.",
      );
  });
  return quiz;
}

export function exportQuiz(q: Quiz) {
  downloadFile(
    q.title + ".json",
    new Blob([JSON.stringify(validate(q), null, 2)], {
      type: "application/json",
    }),
  );
}
