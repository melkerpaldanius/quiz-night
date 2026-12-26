import type { Kind, Question, Quiz } from "./types.ts";
import { maxSpellings, otherSpellings } from "./answers.ts";
import { isCard, nameAt } from "./cards.ts";
import { blank, checkSize, fewestAnswers, hasChoiceKey } from "./quizDraft.ts";
import { isEmptyMeme } from "./meme.ts";
import { awardsPoints, hasKey, valid, validKey } from "./scoring.ts";

export function duplicateQuiz(source: Quiz): Quiz {
  // The title input counts UTF-16 code units. Drop a partial surrogate pair.
  const title = ("Copy of " + source.title)
    .slice(0, 100)
    .replace(/[\uD800-\uDBFF]$/, "");
  return { ...structuredClone(source), id: "", title };
}

// One thing can stand between two ends, and empty answers stay behind. Every
// other type gets back what it needs.
function fitAnswers(options: Question["options"], next: Kind) {
  const kept =
    next === "ends" ? options.filter((o) => o.text || o.image) : options;
  const missing = Math.max(0, fewestAnswers(next) - kept.length);
  return [...kept, ...Array.from({ length: missing }, () => ({ text: "" }))];
}

export function changeQuestionType(q: Question, next: Kind): Question {
  const init = blank(next);
  if (
    next !== "boolean" &&
    init.options.length &&
    q.options.length &&
    q.type !== "boolean"
  ) {
    init.options = fitAnswers(q.options, next);
    if (next === "order") {
      init.correct = init.options.map((_, i) => i);
    } else if (hasChoiceKey(next)) {
      // Only a selection can transfer. An ordering also stores indices,
      // but those describe positions, even when the new type allows many.
      init.correct =
        hasChoiceKey(q.type) && valid(init, q.correct) ? q.correct : [];
    }
  }
  // These only make sense for the type that they were chosen for.
  const { accept: _, closest: __, words: ___, ends: ____, golden, ...kept } = q;
  // A title card does not show its time, so nobody could correct it there.
  const hidden = next === "title" && !validTimer(q.seconds);
  const seconds = hidden ? init.seconds : q.seconds;
  const changed = { ...kept, ...init, prompt: q.prompt, seconds };
  return golden && awardsPoints(changed) ? { ...changed, golden } : changed;
}

const hasChoices = ({ type, options }: Question) =>
  type !== "boolean" && options.some((o) => o.text || o.image);

// Someone who goes through the types one by one, as with the arrow keys, passes
// some that cannot hold the choices. Take them back from an earlier version of
// the question, newest first. So do the names of two ends, and a circle as long as
// the photo is the same.
// Other settings belong to their own type only.
export function changeTypeAgain(
  q: Question,
  next: Kind,
  earlier: Question[],
): Question {
  const changed = changeQuestionType(q, next);
  const ends = earlier.find((e) => e.type === next)?.ends;
  if (ends) changed.ends = ends;
  if (next === "spot") {
    const old = earlier.find((e) => e.type === next && e.image === q.image);
    return old ? { ...changed, correct: old.correct } : changed;
  }
  if (next === "boolean" || !changed.options.length || hasChoices(changed))
    return changed;
  const old = earlier.find(hasChoices);
  if (!old) return changed;
  const { options, correct } =
    old.type === next ? old : changeQuestionType(old, next);
  return { ...changed, options, correct };
}

// A circle marks something in one photo and would be wrong on any other.
export function changePhoto(q: Question, image?: string): Partial<Question> {
  return {
    image,
    stepPhoto: image ? q.stepPhoto : undefined,
    ...(q.type === "spot" && image !== q.image && { correct: [] }),
  };
}

export function copyQuestion(questions: Question[], index: number) {
  const list = [...questions];
  list.splice(index + 1, 0, structuredClone(questions[index]));
  return list;
}

export function moveQuestion(
  questions: Question[],
  index: number,
  delta: number,
) {
  const list = [...questions];
  const [moved] = list.splice(index, 1);
  list.splice(index + delta, 0, moved);
  return list;
}

// A new draft starts with one empty question. Nobody misses it.
export function isUntouched([q, ...more]: Question[]) {
  return (
    !more.length &&
    !q.prompt &&
    !q.text &&
    !q.image &&
    !q.ends?.some(Boolean) &&
    !q.clip &&
    !(typeof q.correct === "string" && q.correct) &&
    (!q.meme || isEmptyMeme(q.meme)) &&
    q.options.every((option) => !option.text && !option.image)
  );
}

// Where the added questions begin. They take the place of an untouched draft.
export const firstAdded = (questions: Question[], index: number) =>
  isUntouched(questions) ? 0 : index + 1;

// Adds all of the questions after the current one, or none if they do not fit.
export function insertQuestions(quiz: Quiz, index: number, added: Question[]) {
  const { questions } = quiz;
  const at = firstAdded(questions, index);
  const list = [
    ...questions.slice(0, at),
    ...structuredClone(added),
    ...(at ? questions.slice(at) : []),
  ];
  if (list.length > 100) throw Error("A quiz can have up to 100 questions.");
  checkSize({ ...quiz, questions: list });
  return list;
}

export function withTimer(questions: Question[], seconds: number) {
  if (!validTimer(seconds)) return questions;
  return questions.map((item) => (isCard(item) ? item : { ...item, seconds }));
}

const missingKeys: Partial<Record<Kind, string>> = {
  number: "Enter a number, for example 1.25.",
  text: "Enter the correct answer.",
  spot: "Place the circle on the photo.",
};

function missingEnd({ ends = ["", ""] }: Question) {
  const index = ends.findIndex((name) => !name.trim());
  if (index < 0) return;
  const side = index ? "right" : "left";
  return { field: "end-" + index, message: `Name the ${side} end.` };
}

export type DraftIssue = { index?: number; field: string; message: string };

// Only locate editable fields after validation rejects a draft. Import, storage
// and whole-quiz errors should never move focus to an unrelated question.
export function firstDraftIssue(draft: Quiz): DraftIssue | undefined {
  if (!draft.title.trim())
    return { field: "title", message: "Give your quiz a title." };
  for (const [index, q] of draft.questions.entries()) {
    const issue = (field: string, message: string) => ({
      index,
      field,
      message: `${nameAt(draft.questions, index)} · ${message}`,
    });
    if (!q.prompt.trim())
      return issue(
        "prompt",
        isCard(q) ? "Enter a heading." : "Enter a question.",
      );
    // Saving leaves out the rest of what it was before.
    if (isCard(q)) continue;
    if (!validTimer(q.seconds))
      return issue("seconds", "Enter a whole number from 5 to 300 seconds.");
    const unnamed = q.type === "ends" ? missingEnd(q) : undefined;
    if (unnamed) return issue(unnamed.field, unnamed.message);
    const what = q.type === "ends" ? "thing" : "answer";
    for (const [i, option] of q.options.entries()) {
      if (q.type === "picture" && !option.image)
        return issue("photo-" + i, `Add a photo to answer ${i + 1}.`);
      if (!option.text.trim() && !option.image)
        return issue("option-" + i, `Add text or a photo to ${what} ${i + 1}.`);
    }
    if (q.type === "spot" && !q.image)
      return issue("photo", "Add a photo to point at.");
    if (hasKey(q) && !validKey(q))
      return issue(
        "correct",
        missingKeys[q.type] ?? "Select a correct answer.",
      );
    const spellings = q.type === "text" ? otherSpellings(q) : [];
    if (spellings.length > maxSpellings)
      return issue("accept", `Accept up to ${maxSpellings} other spellings.`);
    if (spellings.some((spelling) => spelling.length > 180))
      return issue("accept", "Use up to 180 characters for each spelling.");
    if (q.meme && !q.meme.image && !isEmptyMeme(q.meme))
      return issue("meme-photo", "Add a photo to the meme.");
  }
}

export function validTimer(seconds: number) {
  return Number.isInteger(seconds) && seconds >= 5 && seconds <= 300;
}
