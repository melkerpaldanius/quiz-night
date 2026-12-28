import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { asked } from "./cards.ts";
import { normalizeNumberKey } from "./scoring.ts";
import { validate } from "./quiz.ts";
import type { Quiz, QuizSummary, Report } from "./types.ts";

export class UnreadableSnapshot extends Error {
  constructor() {
    super(
      "Could not read a saved quiz, photo or sound. Restore the missing files from your backup.",
    );
  }
}

// Photos and sounds are files of their own beside the database.
const isFile = (key: string) => key === "image" || key === "clip";

// A photo's name promises its whole content. Write it under another name first,
// so that a full disk or a crash cannot leave part of it behind that promise.
// Earlier versions could, so also replace a file whose content is wrong.
function writePhoto(path: string, bytes: Buffer) {
  if (existsSync(path) && readFileSync(path).equals(bytes)) return;
  const partial = path + ".partial";
  try {
    writeFileSync(partial, bytes, { flush: true });
    renameSync(partial, path);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

const checksum = (text: string) =>
  createHash("sha256").update(text).digest("hex");

export const quizVersion = (quiz?: Quiz) =>
  quiz ? checksum(JSON.stringify(quiz)) : undefined;

// A synchronous boundary for the local API. Conditional saves compare the
// version and persist the quiz atomically, accepting an identical retry.
export interface QuizStorage {
  encode(snapshot: Quiz | Report): string;
  decode<T extends Quiz | Report>(body: string): T;
  save(quiz: Quiz): void;
  saveIfVersion(
    quiz: Quiz,
    expected: unknown,
  ): { version: string; stamp: string | undefined } | undefined;
  get(id: string): Quiz | undefined;
  cover(id: string): string | undefined;
  stamp(id: string): string | undefined;
  list(warnings?: string[]): QuizSummary[];
  legacyList(warnings: string[]): Quiz[];
  delete(id: string): void;
  deleteIfVersion(id: string, stamp: unknown, version: unknown): boolean;
}

// Consumers await one complete operation; the local adapter keeps SQLite's
// comparison and write inside the existing synchronous transaction.
export interface AsyncQuizStorage {
  encode: QuizStorage["encode"];
  decode: QuizStorage["decode"];
  get(id: string): Promise<Quiz | undefined>;
  cover(id: string): Promise<string | undefined>;
  list(warnings?: string[]): Promise<QuizSummary[]>;
  legacyList(warnings: string[]): Promise<Quiz[]>;
  saveIfVersion(
    quiz: Quiz,
    expected: unknown,
  ): Promise<{ version: string; stamp: string | undefined } | undefined>;
  deleteIfVersion(
    id: string,
    stamp: unknown,
    version: unknown,
  ): Promise<boolean>;
}

export function asyncQuizStorage(store: QuizStorage): AsyncQuizStorage {
  return {
    encode: (snapshot) => store.encode(snapshot),
    decode: (body) => store.decode(body),
    get: async (id) => store.get(id),
    cover: async (id) => store.cover(id),
    list: async (warnings) => store.list(warnings),
    legacyList: async (warnings) => store.legacyList(warnings),
    saveIfVersion: async (quiz, expected) =>
      store.saveIfVersion(quiz, expected),
    deleteIfVersion: async (id, stamp, version) =>
      store.deleteIfVersion(id, stamp, version),
  };
}

export class Store implements QuizStorage {
  private db: DatabaseSync;
  private images: string;
  constructor(dir: string) {
    this.images = join(dir, "images");
    mkdirSync(this.images, { recursive: true });
    this.db = new DatabaseSync(join(dir, "quizzes.sqlite"));
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS quizzes (id TEXT PRIMARY KEY, body TEXT NOT NULL)",
    );
  }

  // Quizzes, assigned copies and reports can all refer to the same immutable file.
  encode(snapshot: Quiz | Report) {
    return JSON.stringify(snapshot, (key, value) => {
      if (!isFile(key) || !value) return value;
      const [prefix, data] = value.split(",");
      const hash = checksum(value);
      const path = join(this.images, hash);
      writePhoto(path, Buffer.from(data, "base64"));
      return prefix + "," + hash;
    });
  }
  decode<T extends Quiz | Report>(body: string): T {
    try {
      return JSON.parse(body, (key, value) => {
        if (value?.type === "number" && typeof value.correct === "string")
          value.correct = normalizeNumberKey(value.correct);
        if (!isFile(key)) return value;
        const [prefix, hash] = value.split(",");
        // The first release stored photos inline in assignments and reports.
        if (!/^[a-f0-9]{64}$/.test(hash)) {
          if (
            /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(
              value,
            )
          )
            return value;
          throw Error("Invalid photo reference");
        }
        return prefix + "," + readFileSync(join(this.images, hash), "base64");
      });
    } catch {
      throw new UnreadableSnapshot();
    }
  }
  save(quiz: Quiz) {
    this.write(validate(quiz));
  }
  private write(quiz: Quiz) {
    const body = this.encode(quiz);
    this.db
      .prepare("INSERT OR REPLACE INTO quizzes VALUES (?,?)")
      .run(quiz.id, body);
  }
  // Keep the comparison and write in one SQLite transaction. A retry whose
  // requested content is already saved succeeds even with its old version.
  saveIfVersion(quiz: Quiz, expected: unknown) {
    const validated = validate(quiz);
    const version = checksum(JSON.stringify(validated));
    // Let competing processes finish a short write on this path only.
    this.db.exec("PRAGMA busy_timeout = 1000");
    try {
      this.db.exec("BEGIN IMMEDIATE");
      const current = quizVersion(this.get(validated.id));
      if (current !== version && current !== expected) {
        this.db.exec("COMMIT");
        return undefined;
      }
      if (current !== version) this.write(validated);
      const stamp = this.stamp(validated.id);
      this.db.exec("COMMIT");
      return { version, stamp };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    } finally {
      this.db.exec("PRAGMA busy_timeout = 0");
    }
  }
  get(id: string) {
    const row = this.db.prepare("SELECT body FROM quizzes WHERE id=?").get(id);
    return row ? this.decode<Quiz>(String(row.body)) : undefined;
  }
  // Reads the names of photos and sounds and leaves the files alone, because all
  // of a library together can be too much for one answer and for a running game.
  private summarize(body: string): QuizSummary {
    try {
      const quiz = JSON.parse(body, (key, value) => {
        if (isFile(key))
          accessSync(join(this.images, value.split(",")[1]), constants.R_OK);
        return value;
      }) as Quiz;
      const { id, title, theme, image } = quiz;
      return {
        id,
        title,
        theme,
        questions: asked(quiz.questions).length,
        stamp: checksum(body),
        ...(image && { cover: true }),
      };
    } catch {
      throw new UnreadableSnapshot();
    }
  }
  // Reads one photo, not those of the questions.
  cover(id: string) {
    const row = this.db
      .prepare(
        "SELECT json_extract(body,'$.image') AS image FROM quizzes WHERE id=?",
      )
      .get(id);
    if (!row?.image) return;
    return this.decode<Quiz>(JSON.stringify({ image: row.image })).image;
  }
  // Tells whether a saved quiz has changed, without reading its photos.
  stamp(id: string) {
    const row = this.db.prepare("SELECT body FROM quizzes WHERE id=?").get(id);
    return row && checksum(String(row.body));
  }
  list(warnings: string[] = []) {
    return this.readAll(warnings, (body) => this.summarize(body));
  }
  legacyList(warnings: string[]) {
    return this.readAll(warnings, (body) => this.decode<Quiz>(body));
  }
  private readAll<T>(warnings: string[], read: (body: string) => T) {
    const quizzes: T[] = [];
    for (const row of this.db
      .prepare("SELECT id,body FROM quizzes ORDER BY rowid DESC")
      .iterate()) {
      try {
        quizzes.push(read(String(row.body)));
      } catch (e) {
        if (!(e instanceof UnreadableSnapshot)) throw e;
        warnings.push("Quiz " + row.id + " is unavailable. " + e.message);
      }
    }
    return quizzes;
  }
  deleteIfVersion(id: string, stamp: unknown, version: unknown) {
    this.db.exec("PRAGMA busy_timeout = 1000");
    try {
      this.db.exec("BEGIN IMMEDIATE");
      const current = this.stamp(id);
      const known =
        stamp === undefined
          ? version === quizVersion(this.get(id))
          : stamp === current;
      if (current && !known) {
        this.db.exec("COMMIT");
        return false;
      }
      this.delete(id);
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("ROLLBACK");
      throw error;
    } finally {
      this.db.exec("PRAGMA busy_timeout = 0");
    }
  }
  delete(id: string) {
    this.db.prepare("DELETE FROM quizzes WHERE id=?").run(id);
  }
  close() {
    this.db.close();
  }
}
