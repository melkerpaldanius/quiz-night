// Long-lived worker for the Ephyra property tests. Reads one JSON request per
// line and answers with one JSON line. It only calls the app and records what
// happens. Every judgement about right and wrong lives in the Rust tests.
import { localPrincipal, type LocalPrincipal } from "../../src/identity.ts";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as scoring from "../../src/scoring.ts";
import * as quizzes from "../../src/quiz.ts";
import * as drafts from "../../src/draft.ts";
import { nearest } from "../../src/closest.ts";
import { combineRatings } from "../../src/ratings.ts";
import { questionBox } from "../../src/questionBox.ts";
import { standingsCsv } from "../../src/standings.ts";
import { games } from "../../src/game.ts";
import { LivePhotos } from "../../src/photos.ts";
import { generate, launch } from "../../src/server.ts";
import type { Question, Quiz, Report } from "../../src/types.ts";

type Json = any;

const attempt = (work: () => unknown) => {
  try {
    return { value: work() ?? null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
};

// --- A clock the test controls, so a 20 second round takes no time ---------
class Clock {
  now = 1_700_000_000_000;
  private next = 1;
  private queue = new Map<number, { at: number; run: () => void }>();
  private real = {
    set: globalThis.setTimeout,
    clear: globalThis.clearTimeout,
    now: Date.now,
  };
  install() {
    const g = globalThis as Json;
    g.setTimeout = (run: () => void, ms = 0) => {
      const id = this.next++;
      this.queue.set(id, { at: this.now + Math.max(0, ms), run });
      const handle = { id, unref: () => handle, ref: () => handle };
      return handle;
    };
    g.clearTimeout = (handle?: { id: number }) => {
      if (handle) this.queue.delete(handle.id);
    };
    Date.now = () => this.now;
  }
  restore() {
    const g = globalThis as Json;
    g.setTimeout = this.real.set;
    g.clearTimeout = this.real.clear;
    Date.now = this.real.now;
  }
  advance(ms: number) {
    const end = this.now + ms;
    for (;;) {
      let due: [number, { at: number; run: () => void }] | undefined;
      for (const entry of this.queue)
        if (entry[1].at <= end && (!due || entry[1].at < due[1].at))
          due = entry;
      if (!due) break;
      this.queue.delete(due[0]);
      this.now = Math.max(this.now, due[1].at);
      due[1].run();
    }
    this.now = end;
  }
}

// --- A whole evening of quiz, played synchronously against src/game.ts -----
class Device {
  id: string;
  data: { principal: LocalPrincipal };
  handlers = new Map<string, ((...args: Json[]) => void)[]>();
  inbox: [string, Json][] = [];
  // What the screen shows, folded the same way as in Live.tsx.
  view: Json = null;
  constructor(id: string, host: boolean) {
    this.id = id;
    this.data = { principal: localPrincipal(host) };
  }
  on(event: string, run: (...args: Json[]) => void) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), run]);
    return this;
  }
  emit(event: string, data?: Json) {
    // Socket.IO serializes at once. Later mutations must not leak in.
    const sent = data === undefined ? null : JSON.parse(JSON.stringify(data));
    this.inbox.push([event, sent]);
    if (event === "state") this.view = sent;
    if (event === "progress" && this.view)
      this.view = { ...this.view, ...sent };
    if (event === "closed" || event === "removed") this.view = null;
  }
  call(event: string, body?: Json): Json {
    let reply: Json = null;
    for (const run of this.handlers.get(event) ?? [])
      run(body, (ack: Json) => (reply = ack ?? {}));
    return reply;
  }
  drop() {
    for (const run of this.handlers.get("disconnect") ?? []) run();
  }
}

// The tests name the answers of an ordering and of favorites by their place in
// the saved quiz. Find the same words on the screen, where they are mixed.
function onScreen(question: Question | undefined, answer: Json): Json {
  if (!question || !scoring.isRanked(question) || !Array.isArray(answer))
    return answer;
  const shown = question.options.map(({ text }) => text);
  return answer.map((i) => {
    const place = shown.indexOf("Option " + i);
    return place < 0 ? i : place;
  });
}

class SessionDriver {
  readonly reports: Report[] = [];
  private devices = new Map<number, Device>();
  private tokens: string[] = [];
  private pin = "";
  private serial = 0;
  private failSave = false;
  private connect: (device: Device) => void = () => {};
  clock: Clock;

  constructor(list: Quiz[], clock: Clock) {
    this.clock = clock;
    const io = {
      httpServer: { once() {} },
      on: (_: string, run: (device: Device) => void) => (this.connect = run),
    };
    games(
      io as Json,
      (id) => list.find((q) => q.id === id),
      (report, key) => {
        if (this.failSave) return { status: "not-written" };
        this.reports.push(JSON.parse(JSON.stringify(report)));
        return { status: "committed", id: key };
      },
      new LivePhotos(),
    );
  }
  private device(n: number) {
    let found = this.devices.get(n);
    if (!found) {
      found = new Device("s" + this.serial++, n < 2);
      this.devices.set(n, found);
      this.connect(found);
    }
    return found;
  }
  // What only a host's screen offers.
  private control(step: Json, d: Device) {
    const { pin, tokens } = this;
    const screen = { pin, index: step.index, phase: step.phase };
    let ack: Json = null;
    switch (step.do) {
      case "skip":
        ack = d.call("skip", screen);
        break;
      case "next":
        this.failSave = !!step.failSave;
        ack = d.call("next", screen);
        this.failSave = false;
        break;
      case "podium":
        this.failSave = !!step.failSave;
        ack = d.call("podium", screen);
        this.failSave = false;
        break;
      case "remove":
        ack = d.call("remove", { ...screen, name: step.name });
        if (!ack.error) tokens.splice(step.player, 1);
        break;
      case "door":
        ack = d.call("door", { pin, closed: step.closed });
        break;
      case "pace":
        ack = d.call("pace", { ...screen, seconds: step.seconds });
        break;
      case "teams":
        ack = d.call("teams", { ...screen, count: step.count });
        break;
      case "approve":
        ack = d.call("approve", {
          ...screen,
          answer: step.answer,
          approved: step.approved,
        });
        break;
      case "pause":
        ack = d.call("pause", { pin, paused: step.paused });
        break;
      case "end":
        ack = d.call("end", screen);
        break;
    }
    return ack;
  }
  private dispatch(step: Json, d: Device) {
    const { pin, tokens } = this;
    let ack: Json = null;
    switch (step.do) {
      case "drop":
        this.devices.delete(step.dev);
        d.drop();
        break;
      case "start":
        ack = d.call("start", { id: step.id, untimed: step.untimed });
        if (ack.pin && !ack.error) {
          this.pin = ack.pin;
          tokens.length = 0;
        }
        break;
      case "resume":
        ack = d.call("resume", { pin });
        break;
      case "join":
        ack = d.call("join", {
          pin,
          name: step.name,
          joinKey: step.joinKey,
          animal: step.animal,
        });
        if (ack.token && !tokens.includes(ack.token)) tokens.push(ack.token);
        break;
      case "rejoin":
        ack = d.call("join", { pin, token: tokens[step.player] });
        break;
      case "vote":
        ack = d.call("vote", {
          index: step.index,
          answer: onScreen(d.view?.question, step.answer),
        });
        break;
      case "team":
        ack = d.call("team", { pin, team: step.team });
        break;
      case "ready":
        d.call("picturesReady", { pin, index: step.index });
        break;
      case "raw":
        // Anything a phone could send, valid or not. "$pin" is the real PIN.
        for (const run of d.handlers.get(step.event) ?? [])
          run(
            ...JSON.parse(JSON.stringify(step.args).replaceAll("$pin", pin)),
            () => {},
          );
        break;
      default:
        ack = this.control(step, d);
    }

    return ack;
  }

  run(step: Json) {
    const { devices, tokens, clock } = this;
    for (const d of devices.values()) d.inbox = [];

    const device = step.dev === undefined ? undefined : this.device(step.dev);
    let ack: Json = null;
    if (step.do === "wait") clock.advance(step.ms);
    else if (device) ack = this.dispatch(step, device);
    if (ack?.token) ack = { ...ack, token: tokens.indexOf(ack.token) };
    if (ack?.pin) ack = { ...ack, pin: ack.pin === this.pin };
    return {
      ack,
      now: clock.now,
      sent: [...devices].map(([n, x]) => [n, x.inbox]),
      views: [...devices].map(([n, x]) => [n, x.view]),
    };
  }
}
function session({ quizzes: list, steps }: { quizzes: Quiz[]; steps: Json[] }) {
  const clock = new Clock();
  clock.install();
  try {
    const driver = new SessionDriver(list, clock);
    return {
      log: steps.map((step) => driver.run(step)),
      reports: driver.reports,
    };
  } finally {
    clock.restore();
  }
}

// --- The real server with a real database in a temporary folder ------------

type SavedQuiz = { id: string; version?: string; old?: string };
// With the questions as a phone got them while the assignment was open.
type OpenTask = { id: string; questions: Question[] };
type Post = (action: string, body: Json, auth?: boolean) => Promise<Json>;

async function quizAction(step: Json, saved: SavedQuiz[], post: Post) {
  let reply: Json = null;
  const slot = saved.length ? saved[step.slot % saved.length] : undefined;
  switch (step.do) {
    case "create":
      reply = await post("save", {
        quiz: step.quiz,
        creationId: step.creationId,
      });
      if (reply.status === 200 && !saved.some((s) => s.id === reply.body.id))
        saved.push({ id: reply.body.id, version: reply.body.version });
      break;
    case "edit":
      if (!slot) break;
      reply = await post("save", {
        quiz: { ...step.quiz, id: slot.id },
        version: step.stale ? slot.old : slot.version,
      });
      if (reply.status === 200) {
        slot.old = slot.version;
        slot.version = reply.body.version;
      }
      break;
    case "delete":
      if (!slot) break;
      reply = await post("delete", { id: slot.id, version: slot.version });
      if (reply.status === 200) saved.splice(saved.indexOf(slot), 1);
      break;
  }
  return reply;
}

async function taskAction(
  step: Json,
  saved: SavedQuiz[],
  tasks: OpenTask[],
  post: Post,
) {
  if (step.do === "assign") {
    if (!saved.length) return null;
    const { id: quiz } = saved[step.slot % saved.length];
    const reply = await post("assign", { id: quiz });
    if (reply.status === 200) {
      const { id } = reply.body;
      const { questions } = (await post("task", { id }, false)).body;
      tasks.push({ id, questions });
    }
    return reply;
  }
  if (!tasks.length) return null;
  const { id, questions } = tasks[step.slot % tasks.length];
  if (step.do === "lastDate")
    return post("lastDate", { id, until: step.until });
  const answers = step.answers.map((answer: Json, i: number) =>
    onScreen(questions[i], answer),
  );
  const { name, attempt: attemptId } = step;
  return post("submit", { id, name, answers, attemptId }, false);
}

function interruptPhoto(dir: string, step: Json) {
  // What a full disk leaves behind: the first bytes of the photo under
  // its final name, and no saved quiz. The host then tries again.
  writeFileSync(
    join(dir, "images", createHash("sha256").update(step.image).digest("hex")),
    Buffer.from(step.image.split(",")[1], "base64").subarray(0, step.bytes),
  );
}

async function snapshot(
  post: Post,
  saved: SavedQuiz[],
  tasks: OpenTask[],
  reply: Json,
) {
  const library = (await post("library", { summaries: true })).body;
  const whole: Json[] = [];
  for (const { id } of library.quizzes)
    whole.push((await post("quiz", { id })).body);
  library.quizzes = whole.map(({ quiz }) => quiz);
  library.versions = Object.fromEntries(
    whole.map(({ quiz, version }) => [quiz.id, version]),
  );
  const open: Json[] = [];
  for (const { id } of tasks)
    open.push((await post("task", { id }, false)).body);
  return {
    reply,
    slots: saved.map((s) => s.id),
    versions: saved.map((s) => s.version),
    library,
    tasks: open,
  };
}
async function storage({ steps }: { steps: Json[] }) {
  const dir = mkdtempSync(join(tmpdir(), "quiz-ephyra-"));
  let app = await launch(dir, 0);
  const post = async (action: string, body: Json, auth = true) => {
    const response = await fetch(app.url + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(auth ? { authorization: "Bearer " + app.secret } : {}),
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text.startsWith("{") ? JSON.parse(text) : text,
    };
  };
  const log: Json[] = [];
  try {
    // Remove the starters so that the model begins with an empty library.
    const first = await post("library", { summaries: true });
    for (const q of first.body.quizzes)
      await post("delete", { id: q.id, stamp: q.stamp });

    const saved: SavedQuiz[] = [];
    const tasks: OpenTask[] = [];
    for (const step of steps) {
      let reply: Json = null;

      switch (step.do) {
        case "restart":
          await app.close();
          app = await launch(dir, 0);
          break;
        case "request":
          reply = await post(step.action, step.body, step.auth);
          break;
        case "interrupted":
          interruptPhoto(dir, step);
          break;
        case "assign":
        case "lastDate":
        case "submit":
          reply = await taskAction(step, saved, tasks, post);
          break;
        default:
          reply = await quizAction(step, saved, post);
      }
      log.push(await snapshot(post, saved, tasks, reply));
    }
    return log;
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

function draft(quiz: Quiz, steps: Json[]) {
  // The editor's own helpers, in the order a host might use them.
  for (const step of steps) {
    const at = step.at % quiz.questions.length;
    const list = quiz.questions;
    const patch = (part: Partial<Question>) => ({
      ...quiz,
      questions: list.map((q, i) => (i === at ? { ...q, ...part } : q)),
    });
    if (step.do === "kind") {
      const changed = drafts.changeQuestionType(list[at], step.kind);
      quiz = {
        ...quiz,
        questions: list.map((q, i) => (i === at ? changed : q)),
      };
    }
    if (step.do === "copy")
      quiz = { ...quiz, questions: drafts.copyQuestion(list, at) };
    if (step.do === "timer")
      quiz = { ...quiz, questions: drafts.withTimer(list, step.seconds) };
    if (step.do === "duplicate") quiz = drafts.duplicateQuiz(quiz);
    if (step.do === "patch") quiz = patch(step.patch);
    // The answer field exists only for typed keys, the marks only for choices.
    if (step.do === "key" && typeof list[at].correct === "string")
      quiz = patch({ correct: step.text });
    if (step.do === "check" && quizzes.hasChoiceKey(list[at].type)) {
      const picks = [...new Set<number>(step.picks)]
        .filter((i) => i < list[at].options.length)
        .sort();
      quiz = patch({
        correct: list[at].type === "multi" ? picks : picks.slice(0, 1),
      });
    }
    if (step.do === "option" && list[at].type !== "boolean")
      quiz = patch({
        options: list[at].options.map((o, i) =>
          i === step.option ? { ...o, ...step.patch } : o,
        ),
      });
  }
  return {
    quiz,
    issue: drafts.firstDraftIssue(quiz) ?? null,
    checked: attempt(() => quizzes.validate(quiz)),
  };
}

function questionsForHost(steps: [number, number, number][]) {
  const box = questionBox<number>();
  return steps.map(([action, player, entry]) => {
    if (action === 0) box.moderate("open", undefined);
    if (action === 1) box.moderate("close", undefined);
    if (action === 2) box.submit(player, "Question " + entry);
    if (action === 3) box.moderate("approve", entry);
    if (action === 4) box.moderate("reject", entry);
    if (action === 5) box.support(player, entry);
    return [0, 1, 2].map((guest) => ({
      ids:
        box.view(guest)?.entries.map(({ id, support }) => [id, support]) ?? [],
      remaining: box.view(guest)?.remaining ?? 3,
    }));
  });
}

async function answer(r: Json): Promise<unknown> {
  switch (r.do) {
    case "points":
      return r.cases.map(([q, a, left]: [Question, Json, number]) => ({
        valid: scoring.valid(q, a),
        points: scoring.points(q, a, left),
      }));
    case "validate":
      return attempt(() => quizzes.validate(r.quiz, { fromFile: r.fromFile }));
    case "paste":
      return attempt(() => quizzes.parsePaste(r.text, r.format));
    case "questionBox":
      return questionsForHost(r.steps);
    case "ratings":
      return combineRatings(
        r.count,
        r.answers.map((answer: number[]) => ({ answer })),
      );
    case "nearest":
      return nearest(r.key, r.guesses);
    case "csv":
      return standingsCsv(r.ranks);
    case "draft":
      return draft(r.quiz, r.steps);
    case "ai": {
      const reply = (body: unknown) => ({ ok: true, json: async () => body });
      try {
        const text = await generate("topic", (async (url: string) =>
          url.endsWith("tags")
            ? reply({ models: [{ name: "local" }] })
            : reply({
                response: JSON.stringify({ questions: r.questions }),
              })) as Json);
        return {
          text,
          parsed: attempt(() => quizzes.parsePaste(text, "text")),
        };
      } catch {
        return { rejected: true };
      }
    }
    case "session":
      return session(r as Json);
    case "storage":
      return storage(r as Json);
  }
  throw Error("Unknown request " + r.do);
}

// Not node:readline, which also ends a line at U+2028 inside a JSON string.
let rest = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) {
  const lines = (rest + chunk).split("\n");
  rest = lines.pop()!;
  for (const line of lines) {
    const request = JSON.parse(line);
    let out: Json;
    try {
      out = { ok: (await answer(request)) ?? null };
    } catch (e) {
      const { stack, cause } = e as Error;
      out = {
        crash:
          (stack ?? String(e)) + (cause ? "\ncause: " + String(cause) : ""),
      };
    }
    process.stdout.write(JSON.stringify({ id: request.id, ...out }) + "\n");
  }
}
process.exit(0);
