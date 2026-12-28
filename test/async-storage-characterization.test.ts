import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch } from "../src/server.ts";

// A deterministic scheduling gate: both clients reach it before either continues.
function gate(count: number) {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    if (--count === 0) release();
    await ready;
  };
}

// This is a model, not a production backend or a distributed-atomicity proof.
class SyntheticAsyncStore {
  value = "original";
  fail: "before" | "after" | undefined;
  async read() {
    return this.value;
  }
  async write(value: string) {
    this.value = value;
  }
  async compareAndSet(expected: string, value: string) {
    if (this.fail === "before") {
      this.fail = undefined;
      throw Error("before commit");
    }
    if (this.value === value) return true;
    if (this.value !== expected) return false;
    this.value = value;
    if (this.fail === "after") {
      this.fail = undefined;
      throw Error("reply lost");
    }
    return true;
  }
}

async function naiveSave(
  store: SyntheticAsyncStore,
  expected: string,
  next: string,
  pause: () => Promise<void>,
) {
  const current = await store.read();
  await pause();
  if (current !== expected) return false;
  await store.write(next);
  return true;
}

async function atomicSave(
  store: SyntheticAsyncStore,
  expected: string,
  next: string,
  pause: () => Promise<void>,
) {
  await pause();
  return store.compareAndSet(expected, next);
}

test("delaying separate read and write exposes a lost update", async () => {
  const store = new SyntheticAsyncStore();
  const pause = gate(2);
  const results = await Promise.all([
    naiveSave(store, "original", "first", pause),
    naiveSave(store, "original", "second", pause),
  ]);
  assert.deepEqual(results, [true, true]);
  assert.equal(await store.read(), "second");
});

test("a synthetic atomic conditional write rejects a competing edit", async () => {
  const store = new SyntheticAsyncStore();
  const pause = gate(2);
  const results = await Promise.all([
    atomicSave(store, "original", "first", pause),
    atomicSave(store, "original", "second", pause),
  ]);
  assert.deepEqual(results.sort(), [false, true]);
  assert.ok(["first", "second"].includes(await store.read()));
});

test("synthetic failures distinguish no commit from a lost acknowledgement", async () => {
  const store = new SyntheticAsyncStore();
  store.fail = "before";
  await assert.rejects(
    store.compareAndSet("original", "first"),
    /before commit/,
  );
  assert.equal(await store.read(), "original");
  store.fail = "after";
  await assert.rejects(store.compareAndSet("original", "first"), /reply lost/);
  assert.equal(await store.read(), "first");
  assert.equal(await store.compareAndSet("original", "first"), true);
  assert.equal(await store.compareAndSet("original", "other"), false);
});

test("local server serializes competing stale quiz saves and survives reopening", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-async-characterization-"));
  let app = await launch(dir, 0);
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const post = (name: string, body: object) =>
    fetch(app.url + "/api/" + name, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + app.secret,
      },
      body: JSON.stringify(body),
    });
  const library = await (await post("library", {})).json();
  const original = library.quizzes[0];
  const opened = await (await post("quiz", { id: original.id })).json();
  const first = {
    quiz: { ...opened.quiz, title: "First edit" },
    version: opened.version,
  };
  const second = {
    quiz: { ...opened.quiz, title: "Second edit" },
    version: opened.version,
  };
  const replies = await Promise.all([
    post("save", first),
    post("save", second),
  ]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
  const winner = replies[0].status === 200 ? first : second;
  assert.equal((await post("save", winner)).status, 200);
  await app.close();
  app = await launch(dir, 0);
  const reopened = await (await post("quiz", { id: original.id })).json();
  assert.equal(reopened.quiz.title, winner.quiz.title);
});

// An await between a room check and publication allows both callers through.
test("negative control: a delayed load after an early room check replaces a game", async () => {
  let current: string | undefined;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const naiveStart = async (id: string) => {
    if (current) return false;
    await waiting;
    current = id;
    return true;
  };
  const first = naiveStart("first"),
    second = naiveStart("second");
  release();
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(current, "second");
});
