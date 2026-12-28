import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
test("handover contains compiled launchers and web assets without personal data or developer dependencies", () => {
  for (const file of [
    "Start Quiz Night.command",
    "Start Quiz Night.cmd",
    "START HERE.txt",
    "LICENSE",
    "app/server.mjs",
    "dist/index.html",
    "dist/app.js",
    "dist/qr.js",
    "dist/quiz-file.js",
    "dist/app.css",
    "Third party notices.txt",
    "Phone test/Phone check.json",
    "Phone test/Run the check.html",
  ]) {
    const path = join("release", "Quiz Night", file);
    assert.ok(existsSync(path), "missing " + path);
    const content = readFileSync(path, "utf8");
    assert.doesNotMatch(content, /\/Users\/[^/]+\/|[a-z]:\\Users\\[^\\]+\\/i);
    assert.ok(!content.includes(process.cwd()) && !content.includes(homedir()));
  }
});

import { cpSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { once, on } from "node:events";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { io } from "socket.io-client";
import { EventEmitter } from "node:events";
import { startWithSignals } from "../src/lifecycle.ts";

test("startup signals wait for launch and close the new application once", async () => {
  const signals = new EventEmitter();
  let finish!: (app: { close: () => Promise<void> }) => void;
  let closes = 0;
  let exits = 0;
  let handlers = 0;
  const starting = new Promise<{ close: () => Promise<void> }>((resolve) => {
    finish = resolve;
  });
  const result = startWithSignals(
    () => starting,
    (handler) => {
      const interrupt = () => handler("SIGINT");
      const terminate = () => handler("SIGTERM");
      signals.on("SIGINT", interrupt);
      signals.on("SIGTERM", terminate);
      handlers =
        signals.listenerCount("SIGINT") + signals.listenerCount("SIGTERM");
      return () => {
        signals.off("SIGINT", interrupt);
        signals.off("SIGTERM", terminate);
      };
    },
    () => exits++,
    (error) => {
      throw error;
    },
  );
  signals.emit("SIGTERM");
  finish({
    async close() {
      closes++;
    },
  });
  assert.equal(await result, undefined);
  assert.equal(handlers, 2);
  assert.equal(closes, 1);
  assert.equal(exits, 1);
  assert.equal(
    signals.listenerCount("SIGINT") + signals.listenerCount("SIGTERM"),
    0,
  );
});

test("signals after startup share one shutdown and do not close a reused server", async () => {
  let handler!: (signal: "SIGINT" | "SIGTERM") => void;
  let closes = 0;
  let exits = 0;
  const started = (close?: () => Promise<void>) =>
    startWithSignals(
      async () => ({ close }),
      (onSignal) => {
        handler = onSignal;
        return () => {};
      },
      () => exits++,
      (error) => {
        throw error;
      },
    );
  await started(async () => {
    closes++;
  });
  handler("SIGINT");
  handler("SIGTERM");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closes, 1);
  assert.equal(exits, 1);
  await started();
  handler("SIGTERM");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closes, 1);
  assert.equal(exits, 2);
});

test("the source entry point exits cleanly on SIGTERM after readiness", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz signal startup-"));
  const child = spawn(process.execPath, [resolve("src/start.ts")], {
    cwd: dir,
    env: { HOME: dir, QUIZ_DIR: dir, PORT: "0", QUIZ_NO_OPEN: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill());
  let output = "";
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("Startup timed out " + output)),
      8000,
    );
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      reject(Error(`Exited before readiness (${code}, ${signal}): ${output}`));
    });
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.includes("running at http://127.0.0.1:")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on("data", (chunk) => (output += chunk));
  });
  await ready;
  child.kill("SIGTERM");
  const [code, signal] = await once(child, "close", {
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(code, 0, output);
  assert.equal(signal, null);
});

test(
  "repeated SIGTERM waits for deferred cleanup",
  { skip: process.platform === "win32" },
  async (t) => {
    const moduleUrl = new URL("../src/lifecycle.ts", import.meta.url).href;
    const script = `
    import { startWithSignals, registerProcessSignals } from ${JSON.stringify(moduleUrl)};
    await startWithSignals(
      async () => ({ close: () => new Promise(resolve => {
        process.send("closing"); process.once("message", resolve);
      }) }),
      handler => registerProcessSignals(signal => { process.send("signal"); handler(signal); }),
      code => process.exit(code), error => { console.error(error); process.exit(1); },
    );
    setInterval(() => {}, 1000);
    process.send("ready");
  `;
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      },
    );
    t.after(() => child.kill("SIGKILL"));
    const messages = on(child, "message", {
      signal: AbortSignal.timeout(8000),
    });
    const next = async () => (await messages.next()).value?.[0];
    const exited = once(child, "exit");
    assert.equal(await next(), "ready");
    child.kill("SIGTERM");
    assert.equal(await next(), "signal");
    assert.equal(await next(), "closing");
    child.kill("SIGTERM");
    assert.equal(
      await Promise.race([next(), exited.then(() => "exited")]),
      "signal",
    );
    child.send("finish");
    assert.deepEqual(await exited, [0, null]);
    await messages.return?.();
  },
);

test("rejected shutdown removes listeners and reports the error once", async () => {
  const signals = new EventEmitter();
  let rejectClose!: (error: Error) => void;
  const failure = new Error("close failed");
  let closes = 0;
  const errors: unknown[] = [];
  await startWithSignals(
    async () => ({
      close: () => {
        closes++;
        return new Promise<void>((_, reject) => {
          rejectClose = reject;
        });
      },
    }),
    (handler) => {
      const stop = () => handler("SIGTERM");
      signals.on("SIGTERM", stop);
      return () => signals.off("SIGTERM", stop);
    },
    () => assert.fail("must not exit successfully"),
    (error) => errors.push(error),
  );
  signals.emit("SIGTERM");
  signals.emit("SIGTERM");
  rejectClose(failure);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closes, 1);
  assert.deepEqual(errors, [failure]);
  assert.equal(signals.listenerCount("SIGTERM"), 0);
});

test("startup and deferred shutdown failures remove signal listeners", async () => {
  for (const failDuringClose of [false, true]) {
    const signals = new EventEmitter();
    const error = new Error("failure");
    const starting = startWithSignals(
      async () => {
        if (!failDuringClose) throw error;
        return {
          close: async () => {
            throw error;
          },
        };
      },
      (handler) => {
        const stop = () => handler("SIGTERM");
        signals.on("SIGTERM", stop);
        return () => signals.off("SIGTERM", stop);
      },
      () => assert.fail("must not exit successfully"),
      () => assert.fail("startup failure is propagated"),
    );
    if (failDuringClose) signals.emit("SIGTERM");
    await assert.rejects(starting, error);
    assert.equal(signals.listenerCount("SIGTERM"), 0);
  }
});

function copyPortableRelease() {
  const base = mkdtempSync(join(tmpdir(), "Quiz release & test-"));
  const dir = join(base, "Quiz Night – Ö");
  cpSync(resolve("release", "Quiz Night"), dir, { recursive: true });
  assert.ok(!existsSync(join(dir, "node_modules")));
  assert.match(
    readFileSync(join(dir, "Start Quiz Night.cmd"), "utf8"),
    /app\\server\.mjs/,
  );
  const data = join(base, "private data");
  const script = join(dir, "Start Quiz Night.command");
  return { base, dir, data, script };
}

async function occupyDefaultPort(t: test.TestContext) {
  const busy = createServer((_, res) => res.end("unrelated service"));
  // Keep tests isolated if the host is already playing on the default port.
  const listening = new Promise<void>((resolve, reject) =>
    busy
      .once("error", (err) =>
        (err as NodeJS.ErrnoException).code === "EADDRINUSE"
          ? resolve()
          : reject(err),
      )
      .listen(3000, "127.0.0.1", resolve),
  );
  await listening;
  t.after(() => {
    if (busy.listening) busy.close();
  });
  return busy;
}

function startPortableRelease(
  { base, dir, data, script }: ReturnType<typeof copyPortableRelease>,
  useLauncher: boolean,
  defaultPortBusy: boolean,
) {
  const proc = spawn(
    useLauncher ? "/bin/bash" : process.execPath,
    [useLauncher ? script : join(dir, "app/server.mjs")],
    {
      cwd: base,
      env: {
        PATH: dirname(process.execPath) + ":/usr/bin:/bin",
        HOME: base,
        QUIZ_DIR: data,
        QUIZ_NO_OPEN: "1",
        npm_config_offline: "true",
        ...(useLauncher && defaultPortBusy ? {} : { PORT: "0" }),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let out = "";
  const started = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("Startup timed out " + out)),
      10000,
    );
    proc.on("exit", () => {
      clearTimeout(timer);
      reject(Error("Stopped " + out));
    });
    proc.on("error", reject);
    proc.stderr.on("data", (b) => (out += b));
    proc.stdout.on("data", (b) => {
      out += b;
      const url = out.match(/http:\/\/127.0.0.1:\d+/)?.[0];
      if (url) {
        clearTimeout(timer);
        resolve(url);
      }
    });
  });
  return { proc, started };
}

async function checkPublicAssets(url: string) {
  const index = await fetch(url);
  assert.match(await index.text(), /Quiz Night/);
  for (const path of [
    "/app.js",
    "/qr.js",
    "/quiz-file.js",
    "/app.css",
    "/api/check",
  ])
    assert.equal((await fetch(url + path)).status, 200);
  for (const path of ["/app/server.mjs", "/quizzes.sqlite", "/sessions.sqlite"])
    assert.equal((await fetch(url + path)).status, 404, path);
  // With the built-in client disabled, Engine.IO rejects this as an invalid handshake.
  assert.equal((await fetch(url + "/socket.io/socket.io.js")).status, 400);
}

async function checkSavedLibrary(url: string, firstStart: boolean) {
  const post = async (action: string, body = {}, token = "") =>
    (
      await fetch(url + "/api/" + action, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          authorization: "Bearer " + token,
        },
        body: JSON.stringify(body),
      })
    ).json();
  const { token } = await post("bootstrap");
  const { quizzes } = await post("library", { summaries: true }, token);
  const { quiz } = await post("quiz", { id: quizzes[0].id }, token);
  assert.equal(quizzes.length, firstStart ? 7 : 8);
  if (firstStart)
    await post(
      "save",
      { quiz: { ...quiz, title: "Persists", id: "saved" } },
      token,
    );
  else assert.equal(quiz.title, "Persists");
  return token;
}

async function checkHostConnections(url: string, token: string) {
  for (const transport of ["websocket", "polling"]) {
    const client = io(url, {
      transports: [transport],
      forceNew: true,
      auth: { token },
      reconnection: false,
    });
    try {
      const reply = await client.timeout(3000).emitWithAck("active", {});
      assert.equal(reply.error, undefined);
    } finally {
      client.disconnect();
    }
  }
}

test(
  "portable release starts from an unrelated folder with Node alone and a busy default port",
  { timeout: 30000 },
  async (t) => {
    const release = copyPortableRelease();
    const busy = await occupyDefaultPort(t);
    for (const [attempt, entry] of ["launcher", "node"].entries()) {
      const { proc, started } = startPortableRelease(
        release,
        entry === "launcher",
        busy.listening,
      );
      try {
        const url = await started;
        assert.notEqual(new URL(url).port, "3000");
        await checkPublicAssets(url);
        const token = await checkSavedLibrary(url, attempt === 0);
        await checkHostConnections(url, token);
      } finally {
        if (proc.exitCode === null && proc.signalCode === null) {
          const done = once(proc, "exit");
          proc.kill("SIGTERM");
          await done;
        }
      }
    }
    const { data, script } = release;
    assert.ok(readdirSync(data).includes("quizzes.sqlite"));
    assert.ok(statSync(script).mode & 0o111);
    assert.equal(spawnSync("/bin/bash", ["-n", script]).status, 0);
  },
);

import { validate } from "../src/quiz.ts";
import { kinds } from "../src/types.ts";
test("the optional phone rehearsal imports every question type and includes pictures", () => {
  const sample = validate(
    JSON.parse(
      readFileSync(
        join("release", "Quiz Night", "Phone test", "Phone check.json"),
        "utf8",
      ),
    ),
  );
  assert.equal(sample.questions.length, 19);
  assert.deepEqual(
    new Set(sample.questions.map((q) => q.type)),
    new Set(kinds),
  );
  const photos = sample.questions.find((q) => q.type === "picture")!;
  assert.equal(photos, sample.questions[10]);
  assert.deepEqual(
    photos.options.map((o) => o.text),
    ["Fox", "Owl", "Bear", "Rabbit"],
  );
  assert.deepEqual(photos.correct, [1]);
  assert.equal(photos.image, photos.options[1].image);
  for (const option of photos.options) {
    const file = join(
      "scripts",
      "woodland",
      option.text.toLowerCase() + ".png",
    );
    const expected = "data:image/png;base64," + readFileSync(file, "base64");
    assert.ok(option.image === expected, "Wrong portrait for " + option.text);
  }
  assert.equal(new Set(photos.options.map((o) => o.image)).size, 4);
  const spot = sample.questions[14];
  assert.equal(spot.type, "spot");
  assert.equal(spot.image, photos.options[1].image);
  const guide = readFileSync(
    join("release", "Quiz Night", "Phone test", "Run the check.html"),
    "utf8",
  );
  for (const q of sample.questions) assert.ok(guide.includes(q.prompt));
  assert.match(guide, /Round 11[^<]*owl[^<]*B/i);
  const last = `After round ${sample.questions.length} choose <b>Show podium`;
  assert.ok(guide.includes(last), last);
  assert.doesNotMatch(guide, /https?:\/\//i);
});
test("the guide includes groups of 20 and 100 with a selectable group size", () => {
  const html = readFileSync(
    "release/Quiz Night/Phone test/Run the check.html",
    "utf8",
  );
  assert.match(html, /20 phones/);
  assert.match(html, /100 phones/);
  assert.match(html, /max="100"/);
});

test("Windows and Mac launch paths are platform-specific even with spaces and a custom system drive", async () => {
  const { dataFolder, browserCommand } = await import("../src/platform.ts");
  const url = "http://127.0.0.1:3000";
  assert.equal(
    dataFolder("darwin", "/Users/Quiz Host", {}),
    "/Users/Quiz Host/Library/Application Support/Quiz Night",
  );
  assert.equal(
    dataFolder("win32", "D:\\Users\\Quiz Host", {}),
    "D:\\Users\\Quiz Host\\AppData\\Local\\Quiz Night",
  );
  assert.equal(
    dataFolder("win32", "D:\\Users\\Quiz Host", {
      LOCALAPPDATA: "D:\\App Files",
    }),
    "D:\\App Files\\Quiz Night",
  );
  assert.equal(
    dataFolder("linux", "/home/player", { XDG_DATA_HOME: "/data" }),
    "/data/Quiz Night",
  );
  assert.deepEqual(
    browserCommand("win32", url, { SystemRoot: "D:\\Windows" }),
    ["D:\\Windows\\System32\\cmd.exe", ["/d", "/c", "start", "", url]],
  );
  assert.deepEqual(browserCommand("darwin", url, {}), ["/usr/bin/open", [url]]);
  assert.deepEqual(browserCommand("linux", url, {}), ["xdg-open", [url]]);
  const batch = readFileSync("release/Quiz Night/Start Quiz Night.cmd", "utf8");
  assert.ok(
    batch.includes('pushd "%~dp0"') &&
      batch.includes('node "app\\server.mjs" --open'),
  );
  assert.equal(batch.replaceAll("\r\n", "").includes("\n"), false);
});
test("invalid port and incomplete extraction give clear errors", () => {
  const dir = mkdtempSync(join(tmpdir(), "quiz-launch-"));
  const cmd = resolve("release/Quiz Night/app/server.mjs");
  for (const value of ["abc", "-1", "65536", "2.5"]) {
    const result = spawnSync(process.execPath, [cmd], {
      env: { HOME: dir, PORT: value, QUIZ_DIR: dir },
      encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /PORT must be a number/);
  }
  cpSync(
    "release/Quiz Night/Start Quiz Night.command",
    join(dir, "Launch.command"),
  );
  const failed = spawnSync("/bin/bash", [join(dir, "Launch.command")], {
    encoding: "utf8",
  });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /Extract the entire/);
});
test("a second start finds an existing Quiz Night window without resetting it", async (t) => {
  const { launch } = await import("../src/server.ts");
  const dir = mkdtempSync(join(tmpdir(), "quiz-start-"));
  const server = await launch(dir, 0);
  t.after(() => server.close());
  const child = spawn(
    process.execPath,
    [resolve("release/Quiz Night/app/server.mjs")],
    {
      env: { HOME: dir, PORT: new URL(server.url).port, QUIZ_DIR: dir },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  t.after(() => child.kill());
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  const [status] = await once(child, "exit", {
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(status, 0);
  assert.ok(output.includes("already open") && output.includes(server.url));
  assert.equal((await fetch(server.url + "/api/check")).status, 200);
});

async function checkStartupProcess(
  t: test.TestContext,
  entry: string,
  dir: string,
  port: string,
  proxyEnv = {},
) {
  const child = spawn(process.execPath, [resolve(entry)], {
    cwd: dir,
    env: { HOME: dir, QUIZ_DIR: dir, PORT: port, ...proxyEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill());
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const [status] = await once(child, "close", {
    signal: AbortSignal.timeout(8000),
  });
  return { status, output };
}

test("startup checks loopback directly when Node uses an HTTP proxy", async (t) => {
  const { launch } = await import("../src/server.ts");
  const dir = mkdtempSync(join(tmpdir(), "quiz proxy data-"));
  const server = await launch(dir, 0);
  t.after(() => server.close());
  for (const entry of ["src/start.ts", "release/Quiz Night/app/server.mjs"]) {
    const { status, output } = await checkStartupProcess(
      t,
      entry,
      dir,
      new URL(server.url).port,
      { NODE_USE_ENV_PROXY: "1", HTTP_PROXY: "http://127.0.0.1:9" },
    );
    assert.equal(status, 0, output);
    assert.match(output, /already open/);
  }
});

async function startBusyPortFixture(
  t: test.TestContext,
  handler: import("node:http").RequestListener,
) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server, "listening");
  return String((server.address() as import("node:net").AddressInfo).port);
}

test("startup rejects redirects from an occupied port", async (t) => {
  const { storageId } = await import("../src/server.ts");
  const dir = mkdtempSync(join(tmpdir(), "quiz redirect data-"));
  const paths: string[] = [];
  const port = await startBusyPortFixture(t, (req, res) => {
    paths.push(req.url ?? "");
    res.writeHead(302, {
      Location: "/other",
      "X-Quiz-Night": "running",
      "X-Quiz-Storage": storageId(dir),
    });
    res.end();
  });
  const { status, output } = await checkStartupProcess(
    t,
    "src/start.ts",
    dir,
    port,
  );
  assert.equal(status, 1, output);
  assert.match(output, /Port .* is busy/);
  assert.deepEqual(paths, ["/api/check"]);
});

test("startup bounds the wait for response headers from an occupied port", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quiz slow response data-"));
  const port = await startBusyPortFixture(t, (_, res) => {
    const socket = res.socket;
    assert.ok(socket);
    socket.write("HTTP/1.1 503 Busy\r\nX-Test: ");
    // Keep the connection active without completing the response headers.
    const writes = setInterval(() => socket.write("x"), 100);
    socket.once("close", () => clearInterval(writes));
  });
  const { status, output } = await checkStartupProcess(
    t,
    "src/start.ts",
    dir,
    port,
  );
  assert.equal(status, 1, output);
  assert.match(output, /Port .* is busy/);
});

async function readWorksheet(page: import("playwright").Page) {
  return page.evaluate(() => {
    const sizes = [];
    const field = document.querySelector<HTMLInputElement>("#count")!;
    for (let i = 1; i <= 100; i++) {
      field.value = String(i);
      field.dispatchEvent(new Event("input"));
      sizes.push(
        Array.from(
          document.querySelectorAll<HTMLTableRowElement>("tbody tr"),
          (row) => ({
            prompt: row.cells[1].textContent,
            steps: Array.from(row.cells)
              .slice(2, 10)
              .map((c) => c.textContent!),
            expected: row.cells[10].textContent,
            displayed: Array.from(row.cells)
              .slice(2, 10)
              .filter((c) => !c.hidden).length,
          }),
        ),
      );
    }
    return sizes;
  });
}

test("phone worksheet matches the scoring rules for every group size from one through 100", async (t) => {
  const { chromium } = await import("playwright");
  const { pathToFileURL } = await import("node:url");
  const { points } = await import("../src/scoring.ts");
  // @ts-expect-error A plain script without types.
  const { picks } = await import("../scripts/rehearsal.mjs");
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const phoneDir = resolve("release", "Quiz Night", "Phone test");
  const quiz = validate(
    JSON.parse(readFileSync(join(phoneDir, "Phone check.json"), "utf8")),
  );
  const page = await browser.newPage();
  const worksheet = join(phoneDir, "Run the check.html");
  if (process.env.QUIZ_TEST_LOOPBACK === "1")
    await page.setContent(readFileSync(worksheet, "utf8"));
  else await page.goto(pathToFileURL(worksheet).href);
  const actual = await readWorksheet(page);
  for (const [index, rows] of actual.entries()) {
    const size = index + 1;
    assert.equal(
      rows.length,
      quiz.questions.length,
      "Missing rows for group size " + size,
    );
    for (const [j, row] of rows.entries()) {
      assert.equal(row.prompt, quiz.questions[j].prompt);
      const q = quiz.questions[j];
      let skipped = 0,
        right = 0;
      for (let i = 0; i < size; i++) {
        const code = row.steps[i % 8];
        if (code === "-") {
          skipped++;
          continue;
        }
        const answer =
          q.type === "rating"
            ? [Number(code)]
            : q.options.length || q.type === "spot"
              ? picks(q, code)
              : code;
        if (points(q, answer, 1) > 0) right++;
      }
      const responses = size - skipped;
      const summary = q.correct.length
        ? right + " correct · " + (responses - right) + " wrong"
        : responses + (responses === 1 ? " response" : " responses");
      assert.equal(
        row.expected,
        summary + " · " + skipped + " skipped",
        "Question " + (j + 1) + " for " + size + " participants",
      );
      assert.equal(row.displayed, Math.min(size, 8));
    }
  }
});

test("the worksheet keeps the expected counts in view beside the longest answers", async (t) => {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  await page.setContent(
    readFileSync("release/Quiz Night/Phone test/Run the check.html", "utf8"),
  );
  await page.getByRole("button", { name: "Eight phones" }).click();
  const hidden = await page
    .locator(".scroll")
    .evaluate((table) => table.scrollWidth - table.clientWidth);
  assert.equal(hidden, 0);
});

test("Bash launcher finds a compatible Node after an older one on PATH", () => {
  const mock = mkdtempSync(join(tmpdir(), "old-node-"));
  const { writeFileSync } = process.getBuiltinModule("node:fs")!;
  writeFileSync(join(mock, "node"), "#!/bin/bash\nexit 1\n", { mode: 0o755 });
  const run = spawnSync(
    "/bin/bash",
    [resolve("release/Quiz Night/Start Quiz Night.command")],
    {
      env: {
        PATH: mock + ":" + dirname(process.execPath) + ":/usr/bin:/bin",
        QUIZ_NO_OPEN: "1",
        PORT: "invalid",
        QUIZ_DIR: mock,
      },
      encoding: "utf8",
    },
  );
  assert.match(run.stderr, /PORT must be a number/);
});
