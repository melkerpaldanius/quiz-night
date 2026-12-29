import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { io } from "socket.io-client";
import type { HostEvent } from "../src/game.ts";
import { launch } from "../src/server.ts";
import { starters } from "../src/starter.ts";
import type { Quiz } from "../src/types.ts";

// What the real server lets through, to whom, and how much of it.

async function serve(
  t: TestContext,
  dir = mkdtempSync(join(tmpdir(), "quiz-access-")),
) {
  const app = await launch(dir, 0);
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= app.close());
  t.after(close);
  const post = (action: string, body: object = {}, token = app.secret) =>
    fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
  const library = async () =>
    (await post("library", { summaries: true })).json();
  const whole = async (id: string) => (await post("quiz", { id })).json();
  function connect(token?: string) {
    const socket = io(app.url, {
      auth: { token },
      transports: ["websocket"],
      reconnection: false,
    });
    t.after(() => socket.disconnect());
    return (event: string, body: object = {}) =>
      socket.timeout(5000).emitWithAck(event, body);
  }
  return { ...app, close, dir, post, library, whole, connect };
}

test("a phone on the network can do nothing that belongs to a host", async (t) => {
  const { post, library, whole, connect, secret } = await serve(t);
  const { quizzes } = await library();
  const { quiz, version } = await whole(quizzes[0].id);
  const { id } = await (await post("assign", { id: quiz.id })).json();
  const hostOnly = {
    pair: {},
    network: {},
    library: {},
    quiz: { id: quiz.id },
    cover: { id: quiz.id },
    report: { id: "1" },
    save: { quiz: { ...quiz, title: "Taken" }, version },
    delete: { id: quiz.id, stamp: quizzes[0].stamp },
    assign: { id: quiz.id },
    stop: { id },
    generate: { topic: "Cats" },
    lastDate: { id, until: 0 },
  };
  for (const token of ["", "guess", "undefined"])
    for (const [action, body] of Object.entries(hostOnly)) {
      const response = await post(action, body, token);
      assert.equal(response.status, 403, action);
    }
  const { tasks, ...after } = await library();
  assert.equal(after.quizzes.length, quizzes.length);
  assert.equal(after.quizzes[0].title, quiz.title);
  assert.equal(tasks.length, 1);

  const host = connect(secret);
  const { pin } = await host("start", { id: quiz.id });
  assert.ok(pin);
  for (const token of [undefined, "", "guess"]) {
    const phone = connect(token);
    const screen = { pin, index: 0, phase: "lobby" };
    for (const [event, body] of Object.entries({
      active: {},
      start: { id: quiz.id },
      next: screen,
      skip: screen,
      end: { ...screen, confirmed: true },
      remove: { ...screen, name: "Ari" },
      door: { ...screen, closed: true },
      allowCheers: { ...screen, enabled: false },
      questionBox: { ...screen, action: "open" },
      pace: { ...screen, seconds: 5 },
      teams: { ...screen, count: 2 },
      pause: { ...screen, paused: true },
      approve: { ...screen, answer: "x", approved: true },
      moderate: { ...screen, word: null },
      podium: screen,
    } satisfies Record<HostEvent | "active" | "start", object>))
      assert.equal((await phone(event, body)).error, "Host only", event);
    assert.ok((await phone("resume", { pin })).error);
  }
  assert.equal((await host("active")).pin, pin);
});

test("HTTP and Socket.IO share the local origin rule", async (t) => {
  const { url } = await serve(t);
  const paths = ["/api/check", "/socket.io/?EIO=4&transport=polling"];
  for (const path of paths) {
    for (const [origin, status] of [
      [url, 200],
      ["https://elsewhere.example", 403],
    ] as const) {
      const response = await fetch(url + path, { headers: { origin } });
      assert.equal(response.status, status, path);
      await response.text();
    }
  }
});

test("a quiz may be as large as the guide says, and a larger one is explained", async (t) => {
  const { post } = await serve(t);
  // A photo may take 2 MB of text, and a whole quiz 8 MB.
  const quiz = (photos: number): Quiz => ({
    ...starters[0],
    id: "large",
    questions: Array.from({ length: photos }, (_, i) => ({
      ...starters[0].questions[0],
      image: "data:image/jpeg;base64,/9j/" + "ABCDE"[i].repeat(1_900_000),
    })),
  });
  const saved = await post("save", { quiz: quiz(4) });
  assert.equal(saved.status, 200, await saved.text());
  const refused = await post("save", { quiz: quiz(5) });
  assert.equal(refused.status, 413);
  assert.match((await refused.json()).error, /too large.*fewer photos/i);
});

test("a deleted starter quiz stays away after a restart, and a new quiz comes first", async (t) => {
  const first = await serve(t);
  const { quizzes } = await first.library();
  const { quiz: gone } = await first.whole(quizzes[0].id);
  await first.post("delete", { id: gone.id, stamp: quizzes[0].stamp });
  const quiz = { ...gone, id: "", title: "Brand new" };
  await first.post("save", { quiz });
  await first.close();
  const { library } = await serve(t, first.dir);
  const titles = (await library()).quizzes.map((q: Quiz) => q.title);
  assert.equal(titles.length, quizzes.length);
  assert.equal(titles[0], "Brand new");
  assert.ok(!titles.includes(gone.title));
});

test("an assignment takes only answers that its questions allow, and keeps the first try", async (t) => {
  const { post, library } = await serve(t);
  const [quiz] = starters;
  const { id } = await (await post("assign", { id: quiz.id })).json();
  const right = quiz.questions.map((q) => q.correct);
  const submit = (answers: unknown, more = {}) =>
    post("submit", { id, name: "Sam", answers, ...more }, "");
  for (const answers of [
    undefined,
    [],
    right.slice(1),
    [...right, [0]],
    right.with(0, [9]),
    right.with(0, "Paris"),
    right.with(0, []),
  ])
    assert.equal((await submit(answers)).status, 400, JSON.stringify(answers));
  const attemptId = "c".repeat(32);
  assert.equal((await submit(right, { attemptId })).status, 200);
  const other = right.with(0, [(Number(right[0][0]) + 1) % 2]);
  assert.equal((await submit(other, { attemptId })).status, 409);
  const { reports } = await library();
  assert.equal(reports.length, 1);
  assert.equal(reports[0].ranks[0].score, 1000 * right.length);
});

test("a Mac host sends a large page in small turns, and all of it arrives", async (t) => {
  const real = Object.getOwnPropertyDescriptor(process, "platform")!;
  t.after(() => Object.defineProperty(process, "platform", real));
  Object.defineProperty(process, "platform", { ...real, value: "darwin" });
  const { url } = await serve(t);
  const whole = Buffer.from(await (await fetch(url + "/app.js")).arrayBuffer());
  // Only another device gets turns, so come from another address.
  const parts = await Promise.all(
    [1, 2, 3].map(
      () =>
        new Promise<Buffer>((resolve, reject) => {
          const signal = AbortSignal.timeout(15_000);
          request(
            url + "/app.js",
            { localAddress: "127.0.0.2", signal },
            async (response) => {
              const chunks: Buffer[] = [];
              try {
                for await (const chunk of response) chunks.push(chunk);
                resolve(Buffer.concat(chunks));
              } catch (error) {
                reject(error);
              }
            },
          )
            .on("error", reject)
            .end();
        }),
    ),
  );
  for (const part of parts) assert.ok(part.equals(whole));
});

test("host HTTP actions require a bearer authorization scheme", async (t) => {
  const { url, secret } = await serve(t);
  const call = (authorization?: string) =>
    fetch(url + "/api/library", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(authorization && { authorization }),
      },
      body: "{}",
    });
  for (const header of [
    undefined,
    secret,
    "Basic  " + secret,
    "NotAuth" + secret,
    "Bearer " + secret + "extra",
  ]) {
    assert.equal((await call(header)).status, 403);
  }
  assert.equal((await call("Bearer " + secret)).status, 200);
  assert.equal((await call("bearer " + secret)).status, 200);
});
