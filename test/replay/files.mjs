// Use the target checkout's import, editor, export and report formatting code.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const fromTarget = (path) => import(pathToFileURL(resolve(path)).href);
const { validate, quizFile } = await fromTarget("src/quiz.ts");
const { withTimer } = await fromTarget("src/draft.ts");
const { standingsCsv, answersCsv } = await fromTarget("src/standings.ts");
const { practiceScore, practiceFeedback } = await fromTarget("src/practice.ts");
const { quiz, report } = JSON.parse(readFileSync(0, "utf8"));
const imported = validate(quiz, { fromFile: true });
const edited = { ...imported, questions: withTimer(imported.questions, 30) };
const blob = quizFile(edited);
const json = await blob.text();
const answers = ["16"];
console.log(
  JSON.stringify({
    imported,
    mime: blob.type,
    exported: JSON.parse(json),
    reopened: validate(JSON.parse(json), { fromFile: true }),
    standings: standingsCsv(report.ranks, report.teams),
    answers: answersCsv(report.rounds),
    practice: {
      score: practiceScore(imported.questions, answers),
      feedback: practiceFeedback(imported.questions, answers, 0),
    },
  }),
);
