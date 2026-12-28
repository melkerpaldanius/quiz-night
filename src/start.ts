import { launchLocal, storageId } from "./server.ts";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { Agent, request } from "node:http";
import { dataFolder, browserCommand } from "./platform.ts";
import { registerProcessSignals, startWithSignals } from "./lifecycle.ts";

process.umask(0o077);
const dir = dataFolder(process.platform, homedir(), process.env);
function checkLocal(url: string) {
  return new Promise<import("node:http").IncomingHttpHeaders | null>(
    (resolve) => {
      // This is a local identity check, even when the process uses a proxy.
      const req = request(
        url + "/api/check",
        {
          method: "HEAD",
          agent: new Agent(),
          signal: AbortSignal.timeout(1500),
        },
        (res) => {
          res.resume();
          // Keep the redirect rejection behavior of the original check.
          const redirect = [301, 302, 303, 307, 308].includes(
            res.statusCode ?? 0,
          );
          resolve(redirect ? null : res.headers);
        },
      );
      req.on("error", () => resolve(null));
      req.end();
    },
  );
}

async function start() {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw Error("PORT must be a number between 0 and 65535.");
  if (!port) return launchLocal(dir, 0);
  // macOS can allow a wildcard listener and a separate loopback listener on the
  // same port. Confirm the browser's address actually reaches Quiz Night.
  let app;
  try {
    app = await launchLocal(dir, port);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
  }
  const url = "http://127.0.0.1:" + port;
  const check = await checkLocal(url);
  if (check?.["x-quiz-night"] === "running") {
    if (check["x-quiz-storage"] === storageId(dir))
      return app ?? { url, close: undefined };
    if (check["x-quiz-storage"] === undefined) {
      await app?.close();
      throw Error(
        "Another version of Quiz Night is still open. Finish your game and close it before restarting.",
      );
    }
  }
  await app?.close();
  if (process.env.PORT)
    throw Error("Port " + port + " is busy. Choose another PORT.");
  console.log("Port 3000 is busy. Using another local port.");
  return launchLocal(dir, 0);
}
function openBrowser(url: string) {
  const [binary, args] = browserCommand(process.platform, url, process.env);
  execFile(binary, args, (error) => {
    if (error) console.log("Open " + url + " in your browser.");
  });
}
try {
  const app = await startWithSignals(
    start,
    registerProcessSignals,
    (code) => process.exit(code),
    (err) => {
      console.error("Could not stop Quiz Night. " + String(err));
      process.exitCode = 1;
    },
  );
  if (!app) process.exit(0);
  console.log(
    "Quiz Night " +
      (app.close ? "running" : "is already open") +
      " at " +
      app.url,
  );
  if (app.close) {
    console.log(
      "Keep this window open and the computer awake. Press Control-C to stop.",
    );
    console.log("Saved games and quizzes: " + dir);
  }
  if (process.argv.includes("--open") && process.env.QUIZ_NO_OPEN !== "1")
    openBrowser(app.url);
} catch (err) {
  console.error(
    "Could not start Quiz Night. " +
      (err instanceof Error ? err.message : String(err)),
  );
  process.exitCode = 1;
}
