import { launchLocal, storageId } from "./server.ts";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { dataFolder, browserCommand } from "./platform.ts";

process.umask(0o077);
const dir = dataFolder(process.platform, homedir(), process.env);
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
  const check = await fetch(url + "/api/check", {
    method: "HEAD",
    signal: AbortSignal.timeout(1500),
    redirect: "error",
  }).catch(() => null);
  if (check?.headers.get("X-Quiz-Night") === "running") {
    if (check.headers.get("X-Quiz-Storage") === storageId(dir))
      return app ?? { url, close: undefined };
    if (!check.headers.has("X-Quiz-Storage")) {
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
  const app = await start();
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
    const close = app.close;
    const stop = () => {
      console.log("Stopping Quiz Night…");
      void close().then(() => process.exit(0));
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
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
