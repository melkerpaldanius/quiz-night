import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

// Package only these known files, even if the build directory contains local experiments.
const files = [
  "START HERE.txt",
  "LICENSE",
  "Start Quiz Night.command",
  "Start Quiz Night.cmd",
  "app/server.mjs",
  "dist/index.html",
  "dist/app.css",
  "dist/app.js",
  "dist/qr.js",
  "dist/quiz-file.js",
  "Phone test/Phone check.json",
  "Phone test/Run the check.html",
  "Third party notices.txt",
].map((file) => "Quiz Night/" + file);
const archive = execFileSync("zip", ["-qX", "-", ...files], {
  cwd: "release",
  maxBuffer: 10 * 1024 * 1024,
});
writeFileSync("release/Quiz Night.zip", archive);
console.log("Created release/Quiz Night.zip (" + archive.length + " bytes)");
