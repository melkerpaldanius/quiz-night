import { DatabaseSync } from "node:sqlite";
import { accessSync, constants } from "node:fs";
import { join } from "node:path";
import { asked } from "./cards.ts";
import { validate } from "./quiz.ts";
import { checksum, quizVersion } from "./quizVersion.ts";
import { LocalSnapshotAssets } from "./localSnapshotAssets.ts";
import { isSnapshotFile, SnapshotCodec } from "./snapshotCodec.ts";
import type { Quiz, QuizSummary, Report } from "./types.ts";

export class UnreadableSnapshot extends Error {
  constructor() {
    super(
      "Could not read a saved quiz, photo or sound. Restore the missing files from your backup.",
    );
  }
}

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
  private codec: SnapshotCodec;
  private readonly ownerNamespace?: string;
  constructor(dir: string, ownerNamespace?: string) {
    if (ownerNamespace !== undefined && (typeof ownerNamespace !== "string" || ownerNamespace.length === 0))
      throw new Error("Owner namespace is required");
    this.images = join(dir, "images");
    this.codec = new SnapshotCodec(new LocalSnapshotAssets(this.images));
    this.db = new DatabaseSync(join(dir, "quizzes.sqlite"));
    this.ownerNamespace = ownerNamespace;
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS quizzes (id TEXT PRIMARY KEY, body TEXT NOT NULL)",
    );
    if (ownerNamespace !== undefined)
      this.db.exec(
        "CREATE TABLE IF NOT EXISTS owned_quizzes (owner TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (owner, id))",
      );
  }

  private get table() {
    return this.ownerNamespace === undefined ? "quizzes" : "owned_quizzes";
  }
  private get key() {
    return this.ownerNamespace === undefined ? [] : [this.ownerNamespace];
  }
  private whereId() {
    return this.ownerNamespace === undefined ? "id=?" : "owner=? AND id=?";
  }
  private withId(id: string) {
    return [...this.key, id];
  }

  // Quizzes, assigned copies and reports can all refer to the same immutable file.
  encode(snapshot: Quiz | Report) {
    return this.codec.encode(snapshot);
  }
  decode<T extends Quiz | Report>(body: string): T {
    try {
      return this.codec.decode<T>(body);
    } catch {
      throw new UnreadableSnapshot();
    }
  }
  save(quiz: Quiz) {
    this.write(validate(quiz));
  }
  private write(quiz: Quiz) {
    const body = this.encode(quiz);
    if (this.ownerNamespace === undefined) {
      this.db
        .prepare("INSERT OR REPLACE INTO quizzes VALUES (?,?)")
        .run(quiz.id, body);
    } else {
      this.db
        .prepare("INSERT OR REPLACE INTO owned_quizzes VALUES (?,?,?)")
        .run(this.ownerNamespace, quiz.id, body);
    }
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
    const row = this.db
      .prepare(`SELECT body FROM ${this.table} WHERE ${this.whereId()}`)
      .get(...this.withId(id));
    return row ? this.decode<Quiz>(String(row.body)) : undefined;
  }
  // Reads the names of photos and sounds and leaves the files alone, because all
  // of a library together can be too much for one answer and for a running game.
  private summarize(body: string): QuizSummary {
    try {
      const quiz = JSON.parse(body, (key, value) => {
        if (isSnapshotFile(key))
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
        `SELECT json_extract(body,'$.image') AS image FROM ${this.table} WHERE ${this.whereId()}`,
      )
      .get(...this.withId(id));
    if (!row?.image) return;
    return this.decode<Quiz>(JSON.stringify({ image: row.image })).image;
  }
  // Tells whether a saved quiz has changed, without reading its photos.
  stamp(id: string) {
    const row = this.db
      .prepare(`SELECT body FROM ${this.table} WHERE ${this.whereId()}`)
      .get(...this.withId(id));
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
      .prepare(
        this.ownerNamespace === undefined
          ? "SELECT id,body FROM quizzes ORDER BY rowid DESC"
          : "SELECT id,body FROM owned_quizzes WHERE owner=? ORDER BY rowid DESC",
      )
      .iterate(...this.key)) {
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
    this.db
      .prepare(`DELETE FROM ${this.table} WHERE ${this.whereId()}`)
      .run(...this.withId(id));
  }
  close() {
    this.db.close();
  }
}

// The namespace is supplied by the caller and treated as an opaque owner key.
// Local Store instances keep using the legacy, unassigned table above.
export class OwnerScopedStore extends Store {
  constructor(dir: string, ownerNamespace: string) {
    if (typeof ownerNamespace !== "string" || ownerNamespace.length === 0)
      throw new Error("Owner namespace is required");
    super(dir, ownerNamespace);
  }
}
