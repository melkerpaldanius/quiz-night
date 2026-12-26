// Smoke-test the extracted archive with the OS's actual launcher and no npm install.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const windows = process.platform === "win32";
const temp = mkdtempSync(join(tmpdir(), "Quiz Night test "));
const archive = resolve(process.argv[2] || "release/Quiz Night.zip");
const cwd = join(temp, "Quiz Night");
const env = {
  ...process.env,
  PORT: "0",
  QUIZ_NO_OPEN: "1",
  QUIZ_DIR: join(temp, "Test storage"),
};

async function check(child) {
  const exit = once(child, "exit");
  const started = new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/running at (http:\/\/127\.0\.0\.1:\d+)\r?\n/);
      if (match) resolve(match[1]);
    });
    const timer = setTimeout(
      () => reject(Error("Startup timeout: " + output)),
      20000,
    );
    timer.unref();
    exit.then(([code]) => {
      clearTimeout(timer);
      reject(Error("Launcher exited early (" + code + "): " + output));
    }, reject);
  });
  try {
    const url = await started;
    for (const path of [
      "/api/check",
      "/",
      "/app.js",
      "/qr.js",
      "/quiz-file.js",
      "/app.css",
    ]) {
      const response = await fetch(url + path, {
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(response.status, 200, path);
      if (path === "/api/check")
        assert.equal(response.headers.get("x-quiz-night"), "running");
      else assert.ok((await response.text()).length > 0, path);
    }
    console.log("Launcher, server and assets passed on", process.platform);
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      // cmd.exe starts Node as a child. Stop the whole test process tree.
      if (windows)
        execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
      else child.kill();
      await exit;
    }
  }
}

try {
  if (windows) execFileSync("tar.exe", ["-xf", archive, "-C", temp]);
  else execFileSync("unzip", ["-q", archive, "-d", temp]);
  const options = { cwd, env, stdio: ["ignore", "pipe", "inherit"] };
  await check(
    windows
      ? spawn("cmd.exe", ["/d", "/c", "call", "Start Quiz Night.cmd"], options)
      : spawn(join(cwd, "Start Quiz Night.command"), [], options),
  );
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
