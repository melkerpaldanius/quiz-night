import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import type { Report, State } from "../../src/types.ts";
import { evening, quiz, storage, version } from "./cases.ts";

export type Json =
  string | number | boolean | null | Json[] | { [key: string]: Json };

function probe(root: string, script: string, request: unknown) {
  const seed = fileURLToPath(new URL("seed.mjs", import.meta.url));
  // The Ephyra worker exits at EOF. A file keeps its final large write
  // synchronous even when the trace exceeds a pipe buffer.
  const directory = mkdtempSync(join(tmpdir(), "quiz-replay-"));
  const path = join(directory, "trace.json");
  const output = openSync(path, "w");
  try {
    const child = spawnSync(process.execPath, ["--import", seed, script], {
      cwd: root,
      input: JSON.stringify(request) + "\n",
      encoding: "utf8",
      timeout: 30_000,
      stdio: ["pipe", output, "pipe"],
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(readFileSync(path, "utf8"));
  } finally {
    closeSync(output);
    rmSync(directory, { recursive: true, force: true });
  }
}

function worker(root: string, request: unknown) {
  const reply = probe(root, "test/ephyra/worker.ts", request);
  assert.ok("ok" in reply, reply.crash);
  return reply.ok;
}

type Log = { ack: { error?: string } | null; views: [number, State | null][] };
const view = (step: Log, device: number) =>
  step.views.find(([id]) => id === device)?.[1];

function screen(state?: State | null) {
  if (!state) return null;
  const {
    phase,
    index,
    count,
    ranks,
    results,
    question,
    me,
    paused,
    deadline,
  } = state;
  return {
    phase,
    index,
    count,
    ...(ranks && { ranks }),
    ...(results && { results }),
    ...(me && { me }),
    ...(paused !== undefined && { paused }),
    deadline,
    ...(question && { key: question.correct }),
    ...(question?.clip && { clip: question.clip }),
    ...(state.voted !== undefined && { voted: state.voted }),
  };
}

// Aliases retain identity across fields and steps. Ordering and all domain
// values are kept. Only the per-process LAN address/port are masked in storage.
function normalizer() {
  const ids = new Map<string, string>();
  const idPattern =
    /^(\/photos\/)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(\.gif)?$/i;
  function normalize(value: Json, path: string[] = []): Json {
    if (typeof value === "string") {
      if (path.at(-1) === "pin" && /^\d{6}$/.test(value)) return "<room>";
      const match = value.match(idPattern);
      if (!match) return value;
      const [, prefix = "", id, suffix = ""] = match;
      if (!prefix && path.at(-1) !== "id" && path.at(-2) !== "slots")
        return value;
      if (!ids.has(id)) ids.set(id, "<id-" + (ids.size + 1) + ">");
      return prefix + ids.get(id) + suffix;
    }
    if (Array.isArray(value))
      return value.map((v, i) => normalize(v, [...path, String(i)]));
    if (!value || typeof value !== "object") return value;
    const library = path.at(-1) === "library";
    return Object.fromEntries(
      Object.entries(value).map(([key, part]) => [
        key,
        library && ["addresses", "port"].includes(key)
          ? (key === "addresses" && Array.isArray(part)) ||
            (key === "port" && typeof part === "number")
            ? "<local transport>"
            : part
          : normalize(part, [...path, key]),
      ]),
    );
  }
  return normalize;
}

export function capture(root: string, full = false): Json {
  const request = evening(full);
  const live: { log: Log[]; reports: Report[] } = worker(root, request);
  for (const [index, { ack }] of live.log.entries())
    assert.ok(
      !ack?.error,
      `step ${index} ${JSON.stringify(request.steps[index])}: ${ack?.error}`,
    );
  assert.equal(live.reports.length, 1, "one completed report");
  const [report] = live.reports;
  assert.equal(report.rounds.length, request.quizzes[0].questions.length - 1);
  const files = fileURLToPath(new URL("files.mjs", import.meta.url));
  const written = probe(root, files, { report, quiz });
  const saved = worker(root, storage);
  for (const [i, step] of saved.entries()) {
    if (step.reply) {
      const request = storage.steps[i];
      assert.equal(
        step.reply.status,
        request.status ?? 200,
        `storage step ${i}`,
      );
    }
  }
  assert.equal(
    saved.at(-2).reply.body.rounds.length,
    1,
    "assignment report reopened",
  );
  const trace = full
    ? live.log.map((observation, index) => ({
        step: request.steps[index],
        observation,
      }))
    : live.log.flatMap((step, index) => {
        const action = request.steps[index];
        if (!["wait", "raw", "approve", "pause", "rejoin"].includes(action.do))
          return [];
        return [
          {
            step: action,
            screens: [0, 1, 2].map((device) => screen(view(step, device))),
          },
        ];
      });
  return normalizer()({
    version,
    live: { trace, report },
    files: written,
    storage: full ? saved : [saved[3], saved.at(-2), saved.at(-1)],
  } as unknown as Json);
}

export function difference(
  expected: Json,
  actual: Json,
  path = "$",
): string | undefined {
  if (isDeepStrictEqual(expected, actual)) return;
  if (
    expected &&
    actual &&
    typeof expected === "object" &&
    typeof actual === "object" &&
    Array.isArray(expected) === Array.isArray(actual)
  ) {
    const a = expected as Record<string, Json>;
    const b = actual as Record<string, Json>;
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const child = Array.isArray(expected)
        ? `${path}[${key}]`
        : `${path}.${key}`;
      if (!Object.hasOwn(a, key)) return child + " is unexpected";
      if (!Object.hasOwn(b, key)) return child + " is missing";
      const found = difference(a[key], b[key], child);
      if (found) return found;
    }
  }
  return `${path}: expected ${JSON.stringify(expected).slice(0, 240)}, got ${JSON.stringify(actual).slice(0, 240)}`;
}
