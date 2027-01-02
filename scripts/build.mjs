import { writeRehearsal } from "./rehearsal.mjs";
import { build } from "esbuild";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import { join } from "node:path";

const out = join("release", "Quiz Night");
const browser = {
  bundle: true,
  minify: true,
  metafile: true,
  target: "es2020",
};
// Players do not need QR codes or the schema for editing quiz files.
const host = await build({
  ...browser,
  entryPoints: { qr: "src/qr.ts", "quiz-file": "src/quiz.ts", "neon-enrollment": "src/neonEnrollmentSdk.ts" },
  outdir: "dist",
  format: "esm",
});
const web = await build({
  ...browser,
  entryPoints: ["src/app.tsx"],
  outfile: "dist/app.js",
  plugins: [
    {
      name: "separate-host-assets",
      setup({ onResolve }) {
        onResolve(
          { filter: /^\.\/(qr|quiz|neonEnrollmentSdk)\.ts$/, namespace: "file" },
          ({ kind, path }) => {
            if (kind !== "dynamic-import") return;
            return {
              path: path === "./qr.ts" ? "/qr.js" : path === "./quiz.ts" ? "/quiz-file.js" : "/neon-enrollment.js",
              external: true,
            };
          },
        );
      },
    },
  ],
});
copyFileSync("index.html", "dist/index.html");
const server = await build({
  entryPoints: ["src/start.ts"],
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  metafile: true,
  outfile: join(out, "app/server.mjs"),
  banner: {
    js: 'import { createRequire as nodeRequire } from "node:module"; const require = nodeRequire(import.meta.url);',
  },
  define: {
    "process.env.WS_NO_BUFFER_UTIL": "true",
    "process.env.WS_NO_UTF_8_VALIDATE": "true",
    "process.env.NODE_ENV": '"production"',
  },
});
mkdirSync(join(out, "dist"), { recursive: true });
for (const file of [
  "dist/index.html",
  "dist/app.css",
  "dist/app.js",
  "dist/qr.js",
  "dist/quiz-file.js",
  "Start Quiz Night.command",
  "START HERE.txt",
  "LICENSE",
])
  copyFileSync(file, join(out, file));
chmodSync(join(out, "Start Quiz Night.command"), 0o755);
writeFileSync(
  join(out, "Start Quiz Night.cmd"),
  readFileSync("Start Quiz Night.cmd", "utf8").replace(/\r?\n/g, "\r\n"),
);

// Include the licenses of the packages actually present in the browser and server bundles.
const dirs = new Set();
for (const result of [web, host, server])
  for (const file of Object.keys(result.metafile.inputs)) {
    const dir = file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
    if (dir) dirs.add(dir);
  }
const notices = [];
for (const dir of Array.from(dirs).sort()) {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const license = readdirSync(dir).find((name) =>
    /^(licen[cs]e|copying)(\..*)?$/i.test(name),
  );
  if (!license) throw Error("Missing third party notice for " + dir);
  notices.push(
    pkg.name +
      " " +
      pkg.version +
      "\n" +
      readFileSync(join(dir, license), "utf8").trim(),
  );
}
writeFileSync(
  join(out, "Third party notices.txt"),
  notices.join("\n\n" + "-".repeat(70) + "\n\n") + "\n",
);
console.log("Built " + out + " with " + notices.length + " license notices");
writeRehearsal(out);
