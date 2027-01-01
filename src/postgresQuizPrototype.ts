import { asked } from "./cards.ts";
import { validate } from "./quiz.ts";
import { checksum } from "./quizVersion.ts";
import type { AsyncQuizStorage } from "./store.ts";
import type { Quiz, QuizSummary } from "./types.ts";

// A transaction must reserve one connection and commit or roll back as a unit.
// SQL is parameterized; the caller owns schema creation and trusted owner binding.
type Row = { body: string | null; version: string | null };
type Connection = {
  query(sql: string, args: readonly unknown[]): Promise<{ rows: Row[] }>;
};
type Database = Connection & {
  transaction<T>(work: (tx: Connection) => Promise<T>): Promise<T>;
};
const columns = "body, version";
const warning = (id: string) =>
  `Quiz ${id} is unavailable. Could not read a saved quiz, photo or sound. Restore the missing files from your backup.`;

function decoded(body: string): Quiz {
  try {
    // Prototype stores canonical complete quiz JSON, including inline data URLs.
    // Local SQLite's content-addressed snapshot references require migration.
    return validate(JSON.parse(body));
  } catch {
    throw Error("Could not read a saved quiz, photo or sound.");
  }
}

async function lock(tx: Connection, owner: string, id: string) {
  await tx.query(
    "INSERT INTO hosted_quiz_prototype (owner, id) VALUES ($1, $2) ON CONFLICT (owner, id) DO NOTHING",
    [owner, id],
  );
  const { rows } = await tx.query(
    `SELECT ${columns} FROM hosted_quiz_prototype WHERE owner = $1 AND id = $2 FOR UPDATE`,
    [owner, id],
  );
  if (rows.length !== 1) throw Error("Quiz storage unavailable.");
  return rows[0];
}

async function discardPlaceholder(tx: Connection, owner: string, id: string) {
  await tx.query(
    "DELETE FROM hosted_quiz_prototype WHERE owner = $1 AND id = $2 AND body IS NULL",
    [owner, id],
  );
}

async function listQuizzes(
  db: Database,
  owner: string,
  warnings: string[],
  summaries: true,
): Promise<QuizSummary[]>;
async function listQuizzes(
  db: Database,
  owner: string,
  warnings: string[],
  summaries: false,
): Promise<Quiz[]>;
async function listQuizzes(
  db: Database,
  owner: string,
  warnings: string[],
  summaries: boolean,
) {
  const { rows } = await db.query(
    "SELECT id, body, version FROM hosted_quiz_prototype WHERE owner = $1 AND body IS NOT NULL ORDER BY ordinal DESC",
    [owner],
  );
  const result: (Quiz | QuizSummary)[] = [];
  for (const row of rows) {
    try {
      if (typeof row.body !== "string" || typeof row.version !== "string")
        throw Error();
      const quiz = decoded(row.body);
      if (!summaries) {
        result.push(quiz);
        continue;
      }
      const { id, title, theme, image } = quiz;
      result.push({
        id,
        title,
        theme,
        questions: asked(quiz.questions).length,
        stamp: checksum(row.body),
        ...(image && { cover: true }),
      });
    } catch {
      warnings.push(warning(String((row as Row & { id: string }).id)));
    }
  }
  return result;
}

async function getQuiz(db: Database, owner: string, id: string) {
  const { rows } = await db.query(
    `SELECT ${columns} FROM hosted_quiz_prototype WHERE owner = $1 AND id = $2 AND body IS NOT NULL`,
    [owner, id],
  );
  return rows[0]?.body ? decoded(rows[0].body) : undefined;
}

async function saveQuiz(
  db: Database,
  owner: string,
  quiz: Quiz,
  expected: unknown,
) {
  const canonical = validate(quiz);
  const body = JSON.stringify(canonical);
  const version = checksum(body);
  return db.transaction(async (tx) => {
    const current = await lock(tx, owner, canonical.id);
    const currentVersion = current.body === null ? undefined : current.version;
    if (currentVersion !== version && currentVersion !== expected) {
      if (current.body === null)
        await discardPlaceholder(tx, owner, canonical.id);
      return undefined;
    }
    if (currentVersion !== version)
      await tx.query(
        "UPDATE hosted_quiz_prototype SET body = $3, version = $4, ordinal = DEFAULT WHERE owner = $1 AND id = $2",
        [owner, canonical.id, body, version],
      );
    return { version, stamp: version };
  });
}

async function deleteQuiz(
  db: Database,
  owner: string,
  id: string,
  stamp: unknown,
  version: unknown,
) {
  return db.transaction(async (tx) => {
    const current = await lock(tx, owner, id);
    if (current.body === null) {
      await discardPlaceholder(tx, owner, id);
      return true;
    }
    const known =
      stamp === undefined
        ? version === current.version
        : stamp === checksum(current.body);
    if (!known) return false;
    await tx.query(
      "DELETE FROM hosted_quiz_prototype WHERE owner = $1 AND id = $2",
      [owner, id],
    );
    return true;
  });
}

export function postgresQuizPrototype(
  db: Database,
  owner: string,
): AsyncQuizStorage {
  if (typeof owner !== "string" || !owner) throw Error("Owner is required.");
  return {
    get: (id) => getQuiz(db, owner, id),
    cover: async (id) => (await getQuiz(db, owner, id))?.image,
    list: (warnings = []) => listQuizzes(db, owner, warnings, true),
    legacyList: (warnings) => listQuizzes(db, owner, warnings, false),
    saveIfVersion: (quiz, expected) => saveQuiz(db, owner, quiz, expected),
    deleteIfVersion: (id, stamp, version) =>
      deleteQuiz(db, owner, id, stamp, version),
  };
}
