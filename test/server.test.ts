import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { qr } from "../src/qr.ts";
import { describeRound } from "../src/report.ts";
import { launch } from "../src/server.ts";
import { starters } from "../src/starter.ts";
import { validate } from "../src/quiz.ts";
test("seven valid quizzes and 110 questions", () => {
  assert.equal(starters.length, 7);
  assert.equal(starters.flatMap((q) => validate(q).questions).length, 110);
});
test("the session QR holds the exact address", async () => {
  const url = "http://192.168.1.4:3000/?pin=123456";
  const png = PNG.sync.read(
    Buffer.from((await qr(url)).split(",")[1], "base64"),
  );
  assert.equal(
    jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data,
    url,
  );
});
test("host pairing, assignment isolation, conflict protection and restart", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/quiz-");
  let app = await launch(dir, 0);
  t.after(() => app.close());
  const api = (path: string, body = {}, token = "") =>
    fetch(app.url + "/api/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
  assert.equal((await api("library")).status, 403);
  const { key } = await (await api("pair", {}, app.secret)).json();
  const { token } = await (await api("redeem", { key })).json();
  assert.ok(token);
  assert.equal((await api("redeem", { key })).status, 403);
  const quiz = { ...starters[0], title: "Changed" };
  const { version } = await (await api("quiz", { id: quiz.id }, token)).json();
  const payload = { quiz, version };
  assert.equal((await api("save", payload, token)).status, 200);
  // The reply can get lost on the Wi-Fi, so the same save again is no conflict.
  const saved = await (await api("save", payload, token)).json();
  assert.equal(saved.id, quiz.id);
  const other = { ...payload, quiz: { ...quiz, title: "Changed as well" } };
  assert.equal((await api("save", other, token)).status, 409);
  assert.equal((await api("delete", { ...payload, id: quiz.id })).status, 403);
  const old = { id: quiz.id, version: payload.version };
  assert.equal((await api("delete", old, token)).status, 409);
  const { id } = await (await api("assign", { id: quiz.id }, token)).json();
  const assigned = await (await api("task", { id })).json();
  assert.deepEqual(assigned.questions[0].correct, []);
  assert.equal(
    (
      await api("submit", {
        id,
        name: "Tester",
        answers: quiz.questions.map((q) => q.correct),
      })
    ).status,
    200,
  );
  await app.close();
  app = await launch(dir, 0);
  assert.equal((await api("library", {}, token)).status, 403);
  const data = await (await api("library", {}, app.secret)).json();
  assert.ok(data.quizzes.some((q: { title: string }) => q.title === "Changed"));
  assert.equal(data.reports[0].ranks[0].score, 15000);
});
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { request } from "node:http";
import { io } from "socket.io-client";
import type { State } from "../src/types.ts";

const photo =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const photoQuiz = {
  ...starters[0],
  id: "picture-demo",
  questions: [{ ...starters[0].questions[0], image: photo }],
};

async function fixture(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "hand-off-"));
  const app = await launch(dir, 0);
  t.after(() => app.close());
  const post = (
    action: string,
    body: object = {},
    token = app.secret,
    headers: Record<string, string> = {},
  ) =>
    fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        authorization: "Bearer " + token,
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const data = async (action: string, body: object = {}) => {
    const r = await post(action, body);
    assert.equal(r.status, 200, action);
    return r.json();
  };
  return { ...app, dir, post, data };
}

test("history and assignments share photo files, load only requested reports, and survive quiz deletion", async (t) => {
  const { dir, data, post } = await fixture(t);
  await data("save", { quiz: photoQuiz });
  const { id } = await data("assign", { id: photoQuiz.id });
  const [{ stamp }] = (await data("library", { summaries: true })).quizzes;
  await data("delete", { id: photoQuiz.id, stamp });
  assert.equal((await data("task", { id })).questions[0].image, photo);
  for (const name of ["First", "Second"])
    await data("submit", {
      id,
      name,
      answers: [photoQuiz.questions[0].correct],
    });
  const { reports } = await data("library");
  assert.equal(reports.length, 2);
  assert.equal(reports[0].ranks[0].name, "Second");
  assert.equal(reports[0].rounds, undefined);
  assert.equal(typeof reports[0].id, "string");
  assert.equal(
    (await data("report", { id: reports[1].id })).rounds[0].question.image,
    photo,
  );
  assert.equal((await post("report", { id: reports[1].id }, "")).status, 403);
  assert.equal((await post("report", { id: "missing" })).status, 404);
  const db = new DatabaseSync(join(dir, "sessions.sqlite"), { readOnly: true });
  try {
    for (const row of db
      .prepare("SELECT body FROM reports UNION ALL SELECT body FROM tasks")
      .all())
      assert.ok(!String(row.body).includes(photo));
  } finally {
    db.close();
  }
  assert.equal(readdirSync(join(dir, "images")).length, 1);
  await data("stop", { id });
  assert.equal((await post("task", { id })).status, 404);
  assert.equal(
    (await post("submit", { id, name: "Late", answers: [[0]] })).status,
    404,
  );
});

test("original database format still opens and can show old inline photos", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "legacy-"));
  const db = new DatabaseSync(join(dir, "sessions.sqlite"));
  db.exec(
    "CREATE TABLE reports(body TEXT); CREATE TABLE tasks(id TEXT PRIMARY KEY, body TEXT)",
  );
  const old = {
    title: "Previous game",
    date: "2026-12-20T20:10:00Z",
    ranks: [{ name: "Tester", score: 900 }],
    rounds: [
      {
        question: photoQuiz.questions[0],
        results: [{ name: "Tester", answer: [0], points: 900 }],
      },
    ],
  };
  db.prepare("INSERT INTO reports VALUES (?)").run(JSON.stringify(old));
  db.prepare("INSERT INTO tasks VALUES (?,?)").run(
    "old",
    JSON.stringify(photoQuiz),
  );
  db.close();
  const app = await launch(dir, 0);
  t.after(() => app.close());
  const data = async (action: string, body = {}) =>
    (
      await fetch(app.url + "/api/" + action, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Authorization: "Bearer " + app.secret,
        },
        body: JSON.stringify(body),
      })
    ).json();
  const { reports } = await data("library");
  assert.equal(reports[0].rounds, undefined);
  assert.deepEqual(await data("report", { id: reports[0].id }), old);
  assert.equal((await data("task", { id: "old" })).questions[0].image, photo);
});

test("missing image isolates a damaged quiz and keeps the remaining library usable", async (t) => {
  const { dir, data, post } = await fixture(t);
  await data("save", { quiz: photoQuiz });
  const [file] = readdirSync(join(dir, "images"));
  renameSync(join(dir, "images", file), join(dir, "backup"));
  const { quizzes, warnings } = await data("library", { summaries: true });
  assert.equal(quizzes.length, 7);
  assert.equal(warnings.length, 1);
  assert.ok(!warnings[0].includes(dir));
  assert.equal((await post("assign", { id: photoQuiz.id })).status, 422);
  assert.equal((await post("save", { quiz: photoQuiz })).status, 422);
});

function wrongHost(url: string, action: string, token = "") {
  return new Promise<{ status: number | undefined; data: string }>(
    (resolve, reject) => {
      const r = request(
        url + "/api/" + action,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "example.invalid",
            authorization: "Bearer " + token,
          },
        },
        (res) => {
          let data = "";
          res.on("data", (d) => (data += d));
          res.on("end", () => resolve({ status: res.statusCode, data }));
        },
      );
      r.on("error", reject);
      r.end("{}");
    },
  );
}

test("admin is local and cross-origin requests are refused", async (t) => {
  const { url, secret, post, data } = await fixture(t);
  assert.equal((await data("bootstrap")).token, secret);
  assert.equal(JSON.parse((await wrongHost(url, "bootstrap")).data).token, "");
  assert.equal((await wrongHost(url, "pair", secret)).status, 403);
  assert.equal(
    (await post("library", {}, secret, { origin: "http://example.invalid" }))
      .status,
    403,
  );
  assert.equal((await post("network", {}, "")).status, 403);
  assert.equal((await data("network")).port, Number(new URL(url).port));
  const socket = io(url, {
    extraHeaders: { origin: "http://example.invalid" },
    transports: ["websocket"],
    reconnection: false,
  });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect_error", () => resolve());
      socket.once("connect", () =>
        reject(Error("Unexpected cross-origin access")),
      );
      AbortSignal.timeout(2000).onabort = () =>
        reject(Error("Missing connection result"));
    });
  } finally {
    socket.disconnect();
  }
});

test("a paired administrator cannot issue new pairing keys and unused keys expire", async (t) => {
  const { post, data } = await fixture(t);
  const pair = await data("pair");
  const { token } = await data("redeem", pair);
  assert.equal((await post("pair", {}, token)).status, 403);
  const other = await data("pair");
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 121000);
  assert.equal((await post("redeem", other)).status, 403);
  t.mock.restoreAll();
});

for (const [type, patch] of [
  ["anonymous", { correct: [] }],
  ["popular", { correct: [] }],
  ["open", { correct: [], options: [] }],
  ["number", { correct: "7", closest: true, options: [] }],
] as const)
  test(`a quiz with a question of type ${type} that needs a room cannot become an assignment`, async (t) => {
    const { post, data } = await fixture(t);
    await data("save", {
      quiz: {
        ...photoQuiz,
        questions: [{ ...photoQuiz.questions[0], type, ...patch }],
      },
    });
    const response = await post("assign", { id: photoQuiz.id });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /live only/);
  });

// The system hands out a port again now and then. fetch keeps connections open,
// and used to post over one that the server before had just closed.
test("a server on the port of the one before it gets the first request", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "same-port-"));
  let app = await launch(dir, 0);
  t.after(() => app.close());
  const bootstrap = async () => {
    const response = await fetch(app.url + "/api/bootstrap", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    return (await response.json()).token;
  };
  // fetch only posts at once over a connection that it has used before.
  for (let i = 0; i < 2; i++) assert.equal(await bootstrap(), app.secret);
  await app.close();
  app = await launch(dir, Number(new URL(app.url).port));
  assert.equal(await bootstrap(), app.secret);
});

async function photoRoom(
  t: test.TestContext,
  transport: "websocket" | "default",
) {
  const { data, url, secret } = await fixture(t);
  await data("save", { quiz: photoQuiz });
  const options =
    transport === "websocket" ? { transports: ["websocket"] } : {};
  const host = io(url, { ...options, auth: { token: secret } });
  const player = io(url, options);
  t.after(() => {
    host.disconnect();
    player.disconnect();
  });
  const timeout = transport === "websocket" ? 2000 : 2500;
  const { pin } = await host
    .timeout(timeout)
    .emitWithAck("start", { id: photoQuiz.id });
  assert.ok(pin);
  const { token } = await player
    .timeout(timeout)
    .emitWithAck("join", { pin, name: "Phone" });
  assert.ok(token);
  const next = (phase: State["phase"]) =>
    host.timeout(timeout).emitWithAck("next", { pin, phase, index: 0 });
  const waitFor = (phase: State["phase"]) =>
    new Promise<State>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error(phase + " timeout")), 6000);
      function read(s: State) {
        if (s.phase === phase) {
          clearTimeout(timeout);
          player.off("state", read);
          resolve(s);
        }
      }
      player.on("state", read);
    });
  return { data, url, host, player, pin, next, waitFor };
}

async function checkLivePhoto(url: string, path: string) {
  assert.match(path, /^\/photos\/[a-z0-9-]+$/);
  const response = await fetch(url + path);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(
    Buffer.from(await response.arrayBuffer()).toString("base64"),
    photo.split(",")[1],
  );
}

test("live photo URLs work during play, expire on close, and never replace report pictures", async (t) => {
  const { data, url, host, player, pin, next, waitFor } = await photoRoom(
    t,
    "websocket",
  );
  async function advance(phase: State["phase"]) {
    assert.equal((await next(phase)).error, undefined);
  }
  const question = waitFor("question");
  const preparing = waitFor("loading");
  await advance("lobby");
  const loading = await preparing;
  assert.equal(loading.waiting, 2);
  assert.equal(loading.pictures?.length, 1);
  host.emit("picturesReady", { pin, index: 0 });
  player.emit("picturesReady", { pin, index: 0 });
  const path = (await question).question!.image!;
  await checkLivePhoto(url, path);
  const reveal = waitFor("results");
  const suspense = waitFor("locked");
  const highlight = waitFor("spotlight");
  await advance("question");
  const lock = await suspense;
  assert.ok(
    lock.deadline - lock.serverTime! >= 1400 &&
      lock.deadline - lock.serverTime! <= 1450,
  );
  const show = await highlight;
  assert.ok(
    show.deadline - show.serverTime! >= 2350 &&
      show.deadline - show.serverTime! <= 2400,
  );
  assert.ok(show.serverTime! >= lock.deadline - 5);
  assert.equal((await reveal).question!.image, path);
  await advance("results");
  await host
    .timeout(2000)
    .emitWithAck("end", { pin, index: 0, phase: "finished" });
  assert.equal((await fetch(url + path)).status, 404);
  const { reports } = await data("library");
  assert.equal(
    (await data("report", { id: reports[0].id })).rounds[0].question.image,
    photo,
  );
});

test("the player app is served precompressed with a working uncompressed fallback", async (t) => {
  const app = await fixture(t);
  const raw = await fetch(app.url + "/app.js", {
    headers: { "accept-encoding": "identity" },
  });
  const packed = await fetch(app.url + "/app.js", {
    headers: { "accept-encoding": "gzip" },
  });
  assert.equal(raw.status, 200);
  assert.equal(raw.headers.get("content-encoding"), null);
  assert.equal(packed.headers.get("content-encoding"), "gzip");
  assert.match(packed.headers.get("vary") || "", /Accept-Encoding/i);
  const bytes = Number(packed.headers.get("content-length"));
  assert.ok(bytes < 160 * 1024, `Compressed player app: ${bytes} bytes`);
  assert.equal(await packed.text(), await raw.text());
  for (const path of ["/", "/app.css", "/qr.js", "/quiz-file.js"]) {
    const response = await fetch(app.url + path);
    assert.equal(response.headers.get("content-encoding"), "gzip");
    assert.ok((await response.text()).length > 200);
  }
});

test(
  "shutdown does not wait for an unfinished HTTP upload",
  { timeout: 4000 },
  async () => {
    const app = await launch(mkdtempSync(join(tmpdir(), "shutdown-")), 0);
    const pending = request(app.url + "/api/save", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": 500 },
    });
    pending.on("error", () => {});
    pending.write("{");
    const [socket] = await once(pending, "socket");
    await once(socket, "connect");
    await fetch(app.url + "/api/check");
    const closed = app.close();
    const timer = setTimeout(() => pending.destroy(), 1200);
    try {
      await closed;
      assert.ok(
        !pending.destroyed,
        "server shutdown should not need a client abort",
      );
    } finally {
      clearTimeout(timer);
      pending.destroy();
    }
  },
);

test("each invite needs only one asset after the HTML and reconnects can reuse the script", async (t) => {
  const app = await fixture(t);
  const html = await (await fetch(app.url + "/?pin=123456")).text();
  assert.ok(html.includes("<style>") && html.includes(".live-board"));
  assert.equal((html.match(/(?:href|src)="\/app\./g) ?? []).length, 1);
  const script = await fetch(app.url + "/app.js");
  const etag = script.headers.get("etag");
  await script.arrayBuffer();
  assert.ok(etag);
  const reload = await fetch(app.url + "/app.js", {
    headers: { "if-none-match": etag },
  });
  assert.equal(reload.status, 304);
  assert.equal((await reload.arrayBuffer()).byteLength, 0);
});

test("a stalled picture client cannot vote before ready or block a host from starting manually", async (t) => {
  const { player: guest, pin, next: send } = await photoRoom(t, "default");
  let state: State | undefined;
  guest.on("state", (s) => {
    state = s;
  });
  await send("lobby");
  const ack = await guest
    .timeout(2500)
    .emitWithAck("vote", { index: 0, answer: [1] });
  assert.ok(ack.error);
  assert.equal(state?.phase, "loading");
  assert.equal(state?.question, undefined);
  assert.equal(state?.deadline, 0);
  const started = new Promise<State>((resolve, reject) => {
    guest.once("state", resolve);
    AbortSignal.timeout(2500).onabort = () => reject(Error("Missing start"));
  });
  await send("loading");
  const opened = await started;
  assert.equal(opened.phase, "question");
  guest.emit("picturesReady", { pin, index: 0 });
  assert.equal(
    (await guest.timeout(2000).emitWithAck("vote", { index: 0, answer: [1] }))
      .error,
    undefined,
  );
  await send("question");
  assert.ok((await send("loading")).error);
});

test(
  "closing a direct WebSocket tab leaves the game and HTTP fallback usable",
  { timeout: 8000 },
  async (t) => {
    const { url, secret } = await fixture(t);
    const host = io(url, {
      auth: { token: secret },
      transports: ["websocket"],
    });
    const first = io(url, { transports: ["websocket"] });
    const other = io(url, { transports: ["polling"] });
    const restored = io(url, { autoConnect: false, transports: ["websocket"] });
    t.after(() => {
      for (const client of [host, first, other, restored]) client.disconnect();
    });
    const { pin } = await host
      .timeout(2500)
      .emitWithAck("start", { id: "pack-0" });
    const { token } = await first
      .timeout(2500)
      .emitWithAck("join", { pin, name: "Ari" });
    assert.ok(token);
    assert.ok(
      (await other.timeout(2500).emitWithAck("join", { pin, name: "Bo" }))
        .token,
    );
    first.disconnect();
    restored.connect();
    assert.equal(
      (await restored.timeout(2500).emitWithAck("join", { pin, token })).token,
      token,
    );
    await host
      .timeout(2500)
      .emitWithAck("next", { pin, index: 0, phase: "lobby" });
    for (const client of [other, restored]) {
      const reply = await client
        .timeout(2500)
        .emitWithAck("vote", { index: 0, answer: [1] });
      assert.equal(reply.error, undefined);
    }
    assert.equal(
      (
        await host
          .timeout(2500)
          .emitWithAck("end", { pin, index: 0, phase: "question" })
      ).error,
      undefined,
    );
  },
);
test("save confirmation includes its persisted version and single assignments have an attendance count", async (t) => {
  const { data } = await fixture(t);
  const { id, version } = await data("save", {
    quiz: { ...photoQuiz, id: "" },
  });
  assert.equal(typeof version, "string");
  assert.equal((await data("quiz", { id })).version, version);
  const task = await data("assign", { id });
  await data("submit", {
    id: task.id,
    name: "Guest",
    answers: [photoQuiz.questions[0].correct],
  });
  const report = await data("report", {
    id: (await data("library")).reports[0].id,
  });
  assert.equal(report.rounds[0].participants, 1);
});

test("deleting a quiz again after a lost reply is no conflict", async (t) => {
  const app = await launch(mkdtempSync(tmpdir() + "/quiz-gone-"), 0);
  t.after(() => app.close());
  const post = (action: string, body: object = {}) =>
    fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + app.secret,
      },
      body: JSON.stringify(body),
    });
  const { quizzes } = await (await post("library", { summaries: true })).json();
  const [{ id, stamp }] = quizzes;
  const { quiz, version } = await (await post("quiz", { id })).json();
  const gone = { id, stamp };
  for (let i = 0; i < 2; i++)
    assert.equal((await post("delete", gone)).status, 200);
  const left = (await (await post("library")).json()).quizzes;
  assert.equal(left.length, quizzes.length - 1);
  // Someone who still edits it has to hear that it is gone.
  const edit = {
    quiz: { ...quiz, title: "Late" },
    version,
  };
  assert.equal((await post("save", edit)).status, 409);
});

test("a damaged report or assignment leaves the rest of the library usable", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/quiz-damaged-");
  const app = await launch(dir, 0);
  t.after(() => app.close());
  const post = async (action: string, body: object = {}) => {
    const response = await fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + app.secret,
      },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200, action);
    return response.json();
  };
  const [quiz] = starters;
  const answers = quiz.questions.map((q) => q.correct);
  const { id } = await post("assign", { id: quiz.id });
  for (const name of ["Ari", "Bo"]) await post("submit", { id, name, answers });
  await post("assign", { id: quiz.id });
  const db = new DatabaseSync(dir + "/sessions.sqlite");
  db.exec("UPDATE reports SET body=substr(body,1,200) WHERE rowid=1");
  db.exec("UPDATE tasks SET body=substr(body,1,200) WHERE rowid=2");
  db.close();
  const library = await post("library");
  assert.equal(library.quizzes.length, starters.length);
  assert.deepEqual(
    library.reports.map((r: { ranks: { name: string }[] }) => r.ranks[0].name),
    ["Bo"],
  );
  assert.equal(library.tasks.length, 1);
  assert.match(library.warnings.join("\n"), /Report 1 is damaged/);
  assert.match(library.warnings.join("\n"), /assignment is damaged/);
});

test("reports list their teams, and one from before teams stays as it was", async (t) => {
  const { dir, data } = await fixture(t);
  const ranks = [{ name: "Ari", score: 900 }];
  const teams = [
    { name: "Foxes", score: 900, members: ["Ari"] },
    { name: "Owls", score: 1000 / 3, members: ["Bo", "Cy", "Di"] },
  ];
  const old = { title: "Old", date: "2026-01-02", ranks, rounds: [] };
  const teamed = { ...old, title: "Teamed", teams };
  const db = new DatabaseSync(join(dir, "sessions.sqlite"));
  t.after(() => db.close());
  for (const report of [old, teamed])
    db.prepare("INSERT INTO reports(body) VALUES (?)").run(
      JSON.stringify(report),
    );
  const { reports } = await data("library");
  assert.deepEqual(reports, [
    { id: "2", title: "Teamed", date: "2026-01-02", ranks, teams },
    { id: "1", title: "Old", date: "2026-01-02", ranks },
  ]);
  assert.deepEqual(await data("report", { id: "1" }), old);
  assert.deepEqual(await data("report", { id: "2" }), teamed);
});

test("a new quiz creation ID survives retries, conflicts and restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-create-"));
  let app = await launch(dir, 0);
  t.after(() => app.close());
  const create = (creationId: string, title = "New copy") =>
    fetch(app.url + "/api/save", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + app.secret,
      },
      body: JSON.stringify({
        quiz: { ...starters[0], id: "", title },
        creationId,
      }),
    });
  const key = "1".repeat(32);
  const [first, second] = await Promise.all([create(key), create(key)]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const saved = await first.json();
  assert.deepEqual(await second.json(), saved);
  await app.close();
  app = await launch(dir, 0);
  assert.deepEqual(await (await create(key)).json(), saved);
  assert.equal((await create(key, "Changed")).status, 409);
  assert.equal((await create("")).status, 400);
  assert.notEqual((await (await create("2".repeat(32))).json()).id, saved.id);
});

test("assignment retries produce one report per attempt, even after restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-attempt-"));
  let app = await launch(dir, 0);
  t.after(() => app.close());
  const post = (action: string, body: object = {}) =>
    fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + app.secret,
      },
      body: JSON.stringify(body),
    });
  const quiz = starters[0];
  const assign = async () =>
    (await (await post("assign", { id: quiz.id })).json()).id;
  const id = await assign();
  const attempt = {
    id,
    name: "Sam",
    answers: quiz.questions.map((q) => q.correct),
    attemptId: "a".repeat(32),
  };
  const count = async () =>
    (await (await post("library")).json()).reports.length;
  const results = await Promise.all([
    post("submit", attempt),
    post("submit", attempt),
  ]);
  for (const response of results)
    assert.deepEqual(await response.json(), { score: 15000 });
  assert.equal(await count(), 1);
  await app.close();
  app = await launch(dir, 0);
  assert.deepEqual(await (await post("submit", attempt)).json(), {
    score: 15000,
  });
  assert.equal(
    (await post("submit", { ...attempt, name: "Changed" })).status,
    409,
  );
  assert.equal(
    (await post("submit", { ...attempt, attemptId: "bad" })).status,
    400,
  );
  assert.equal(await count(), 1);
  assert.equal(
    (await post("submit", { ...attempt, attemptId: "b".repeat(32) })).status,
    200,
  );
  assert.equal(
    (await post("submit", { ...attempt, id: await assign() })).status,
    200,
  );
  assert.equal(await count(), 3);
  await post("stop", { id });
  assert.equal((await post("submit", attempt)).status, 404);
});

test("failed report writes leave no receipt and closing the assignment clears receipts only", async (t) => {
  const { dir, data, post } = await fixture(t);
  const db = new DatabaseSync(join(dir, "sessions.sqlite"));
  t.after(() => db.close());
  const quiz = starters[0];
  const { id } = await data("assign", { id: quiz.id });
  const payload = {
    id,
    attemptId: "a".repeat(32),
    name: "Test",
    answers: quiz.questions.map((q) => q.correct),
  };
  const count = () =>
    db.prepare("SELECT count(*) AS n FROM submission_receipts").get()?.n;
  db.exec(
    "CREATE TRIGGER failSave BEFORE INSERT ON reports BEGIN SELECT RAISE(ABORT,'disk error'); END",
  );
  assert.equal((await post("submit", payload)).status, 500);
  assert.equal(count(), 0);
  db.exec("DROP TRIGGER failSave");
  await data("submit", payload);
  assert.equal(count(), 1);
  await data("stop", { id });
  assert.equal(count(), 0);
  assert.equal((await data("library")).reports.length, 1);
});

test("a meme is saved with the quiz but left out of assignments and their reports", async (t) => {
  const { data } = await fixture(t);
  const meme = { image: photo, text: "Told you so", motion: "bounce" };
  const [question] = photoQuiz.questions;
  await data("save", {
    quiz: { ...photoQuiz, questions: [{ ...question, meme }] },
  });
  const { quiz: saved } = await data("quiz", { id: photoQuiz.id });
  assert.deepEqual(saved.questions[0].meme, meme);
  const { id } = await data("assign", { id: photoQuiz.id });
  const task = await data("task", { id });
  assert.equal(task.questions[0].prompt, question.prompt);
  assert.ok(!JSON.stringify(task).includes("Told you so"));
  await data("submit", { id, name: "Ari", answers: [question.correct] });
  const { reports } = await data("library");
  const report = await data("report", { id: reports[0].id });
  assert.equal(report.rounds[0].question.prompt, question.prompt);
  assert.ok(!JSON.stringify(report).includes("Told you so"));
});

test("title cards are saved with the quiz but left out of assignments and their reports", async (t) => {
  const { data, post } = await fixture(t);
  const [question] = photoQuiz.questions;
  const card = {
    type: "title",
    prompt: "Round 1",
    text: "Look closely",
    image: photo,
    options: [],
    correct: [],
    seconds: 20,
  };
  const quiz = { ...photoQuiz, questions: [card, question, card] };
  await data("save", { quiz });
  const { quiz: saved } = await data("quiz", { id: quiz.id });
  assert.deepEqual(saved.questions, quiz.questions);
  const { id } = await data("assign", { id: quiz.id });
  const task = await data("task", { id });
  assert.deepEqual(
    task.questions.map(({ prompt }: { prompt: string }) => prompt),
    [question.prompt],
  );
  const answers = [question.correct];
  const { score } = await data("submit", { id, name: "Ari", answers });
  assert.equal(score, 1000);
  const { reports } = await data("library");
  const { rounds } = await data("report", { id: reports[0].id });
  assert.equal(rounds.length, 1);

  await data("save", { quiz: { ...quiz, id: "only", questions: [card] } });
  const refused = await post("assign", { id: "only" });
  assert.equal(refused.status, 400);
  assert.equal(
    (await refused.json()).error,
    "Add a question to this quiz first.",
  );
});

test("an open assignment holds no accepted spelling, and any of them earns full points", async (t) => {
  const { data } = await fixture(t);
  const question = {
    type: "text",
    prompt: "The capital of Sweden?",
    options: [],
    correct: "Stockholm",
    accept: ["Sthlm", "Tukholma"],
    seconds: 20,
  };
  const quiz = { ...photoQuiz, id: "spellings", questions: [question] };
  await data("save", { quiz });
  const { quiz: saved } = await data("quiz", { id: quiz.id });
  assert.deepEqual(saved.questions, [question]);
  const { id } = await data("assign", { id: quiz.id });
  const task = await data("task", { id });
  assert.equal(task.questions[0].prompt, question.prompt);
  assert.doesNotMatch(JSON.stringify(task), /Stockholm|Sthlm|Tukholma/);
  assert.deepEqual(
    await data("submit", { id, name: "Ari", answers: ["tukholma"] }),
    { score: 1000 },
  );
  const { reports } = await data("library");
  const [round] = (await data("report", { id: reports[0].id })).rounds;
  assert.equal(round.question.correct, "Stockholm");
  assert.equal(round.results[0].answer, "tukholma");
});

test("an assignment mixes an ordering question once, and the right order scores", async (t) => {
  const { data } = await fixture(t);
  const texts = ["1", "5", "10", "20"];
  const question = {
    type: "order",
    prompt: "Smallest to largest",
    options: texts.map((text) => ({ text })),
    correct: [0, 1, 2, 3],
    seconds: 20,
  };
  const quiz = { ...photoQuiz, id: "ordering", questions: [question] };
  await data("save", { quiz });
  for (let i = 0; i < 10; i++) {
    const { id } = await data("assign", { id: quiz.id });
    const task = async () => (await data("task", { id })).questions[0];
    const { options, correct } = await task();
    const shown = options.map(({ text }: { text: string }) => text);
    assert.notDeepEqual(shown, texts);
    assert.deepEqual(correct, []);
    assert.deepEqual((await task()).options, options, "the same for everyone");
    const right = texts.map((text) => shown.indexOf(text));
    const submit = (name: string, answer: number[]) =>
      data("submit", { id, name, answers: [answer] });
    assert.equal((await submit("Ari", right)).score, 1000);
    assert.equal((await submit("Bo", [0, 1, 2, 3])).score, 0);
  }
  const { reports } = await data("library");
  const { quiz: kept } = await data("quiz", { id: quiz.id });
  assert.deepEqual(kept.questions[0], question);
  const [round] = (await data("report", { id: reports.at(-1).id })).rounds;
  const key = round.question.correct.map(
    (i: number) => round.question.options[i].text,
  );
  assert.deepEqual(key, texts);
});

test("an assignment takes a whole order of favorites, without points or a verdict", async (t) => {
  const { data, post } = await fixture(t);
  const texts = ["Popcorn", "Crisps", "Sweets"];
  const question = {
    type: "favorites",
    prompt: "Which snack is best?",
    options: texts.map((text) => ({ text })),
    correct: [],
    seconds: 20,
  };
  const [scored] = photoQuiz.questions;
  const quiz = { ...photoQuiz, id: "snacks", questions: [question, scored] };
  await data("save", { quiz });
  const { id } = await data("assign", { id: quiz.id });
  const [asked] = (await data("task", { id })).questions;
  const shown = asked.options.map(({ text }: { text: string }) => text);
  assert.deepEqual(shown.toSorted(), texts.toSorted());
  assert.deepEqual(asked.correct, []);
  const submit = (favorites: number[]) => {
    const answers = [favorites, scored.correct];
    return post("submit", { id, name: "Ari", answers });
  };
  for (const part of [
    [0, 1],
    [0, 1, 1],
  ])
    assert.equal((await submit(part)).status, 400);
  const wanted = ["Sweets", "Popcorn", "Crisps"];
  const answer = wanted.map((text) => shown.indexOf(text));
  assert.deepEqual(await (await submit(answer)).json(), { score: 1000 });
  const { reports } = await data("library");
  assert.equal(reports.length, 1);
  const { rounds } = await data("report", { id: reports[0].id });
  const { responses, summary, answer: order } = describeRound(rounds[0]);
  assert.deepEqual(responses, [
    { text: "Ari · Sweets → Popcorn → Crisps", fastest: false },
  ]);
  assert.equal(summary, "1 vote · 0 skipped");
  // The order of one person is no order of a room.
  assert.equal(order, undefined);
});

test("an assignment takes ratings for a part of the things, without points or a verdict", async (t) => {
  const { data, post } = await fixture(t);
  const courses = ["Starter", "Main course", "Dessert"];
  const question = {
    type: "ratings",
    prompt: "How was the dinner?",
    options: courses.map((text) => ({ text })),
    correct: [],
    seconds: 20,
  };
  const [scored] = photoQuiz.questions;
  const quiz = { ...photoQuiz, id: "dinner", questions: [question, scored] };
  await data("save", { quiz });
  const saved = (await data("quiz", { id: quiz.id })).quiz;
  assert.deepEqual(saved.questions[0], question);
  const { id } = await data("assign", { id: quiz.id });
  assert.deepEqual((await data("task", { id })).questions[0], question);
  const submit = (name: string, ratings: number[]) =>
    post("submit", { id, name, answers: [ratings, scored.correct] });
  for (const bad of [[], [0, 0, 0], [5, 5], [1, 2, 6]])
    assert.equal((await submit("Ari", bad)).status, 400);
  const sent = await submit("Ari", [5, 5, 0]);
  assert.deepEqual(await sent.json(), { score: 1000 });
  const { reports } = await data("library");
  assert.equal(reports.length, 1);
  const { rounds } = await data("report", { id: reports[0].id });
  assert.deepEqual(describeRound(rounds[0]), {
    summary: "1 vote · 0 skipped",
    label: "The room’s averages",
    // Those of one person are listed already.
    answer: undefined,
    responses: [{ text: "Ari · Starter: 5, Main course: 5", fastest: false }],
  });
});

test("an assignment counts a golden question twice", async (t) => {
  const { data } = await fixture(t);
  const [question] = photoQuiz.questions;
  const quiz = {
    ...photoQuiz,
    questions: [question, { ...question, golden: true }],
  };
  await data("save", { quiz });
  const { id } = await data("assign", { id: quiz.id });
  assert.equal((await data("task", { id })).questions[1].golden, true);
  const answers = [question.correct, question.correct];
  assert.equal(
    (await data("submit", { id, name: "Ari", answers })).score,
    3000,
  );
  const { reports } = await data("library");
  const { rounds } = await data("report", { id: reports[0].id });
  assert.deepEqual(
    rounds.map((round: any) => round.results[0].points),
    [1000, 2000],
  );
});

test("an assignment takes several words for a cloud, each of them once", async (t) => {
  const { data, post } = await fixture(t);
  const cloud = {
    type: "cloud",
    prompt: "How was your year?",
    options: [],
    correct: [],
    seconds: 20,
  };
  const quiz = { ...photoQuiz, questions: [{ ...cloud, words: 3 }, cloud] };
  await data("save", { quiz });
  const { id } = await data("assign", { id: quiz.id });
  assert.equal((await data("task", { id })).questions[0].words, 3);
  const submission = (first: unknown, second: unknown) => ({
    id,
    name: "Ari",
    answers: [first, second],
    attemptId: "a".repeat(32),
  });
  const three = ["Mint", "Tea", "Ice"];
  for (const answers of [
    [[...three, "Lime"], "Mint"],
    [three, three],
    [[], "Mint"],
  ])
    assert.equal(
      (await post("submit", submission(answers[0], answers[1]))).status,
      400,
    );
  const twice = submission(["Mint", "mint", "Tea"], "Ice");
  // The same attempt again is a retry, not a second report.
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await data("submit", twice), { score: 0 });
  const { reports } = await data("library");
  assert.equal(reports.length, 1);
  const { rounds } = await data("report", { id: reports[0].id });
  assert.deepEqual(
    rounds.map((round: any) => round.results[0].answer),
    [["Mint", "Tea"], "Ice"],
  );
});
