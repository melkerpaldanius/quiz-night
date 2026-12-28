import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { SnapshotCodec, type SnapshotAssets } from "../src/snapshotCodec.ts";
import type { Quiz, Report } from "../src/types.ts";

const image = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
const reference = createHash("sha256").update(image).digest("hex");

class MemoryAssets implements SnapshotAssets {
  private values = new Map<string, string>();
  put(dataUrl: string) {
    const key = createHash("sha256").update(dataUrl).digest("hex");
    this.values.set(key, dataUrl);
    return key;
  }
  get(key: string, prefix: string) {
    const dataUrl = this.values.get(key);
    if (!dataUrl) throw Error("Missing asset");
    return prefix + "," + dataUrl.split(",")[1];
  }
  size() {
    return this.values.size;
  }
}

test("the provider-neutral codec preserves quiz and report snapshots", () => {
  const assets = new MemoryAssets();
  const codec = new SnapshotCodec(assets);
  const quiz: Quiz = {
    id: "codec",
    title: "Codec",
    theme: "#005050",
    music: false,
    questions: [
      {
        type: "number",
        prompt: "How many?",
        options: [],
        correct: "0x10",
        seconds: 20,
        image,
      },
    ],
    image,
  };
  const report: Report = {
    title: "Codec report",
    date: "2026-01-01",
    ranks: [],
    rounds: [{ question: quiz.questions[0], results: [] }],
  };

  const encodedQuiz = codec.encode(quiz);
  const encodedReport = codec.encode(report);
  assert.equal(
    encodedQuiz,
    JSON.stringify(quiz).replaceAll(
      image,
      `data:image/gif;base64,${reference}`,
    ),
  );
  assert.equal(encodedReport.includes(reference), true);
  assert.deepEqual(codec.decode<Quiz>(encodedQuiz), {
    ...quiz,
    questions: [{ ...quiz.questions[0], correct: "16" }],
  });
  assert.deepEqual(codec.decode<Report>(encodedReport), {
    ...report,
    rounds: [
      { question: { ...quiz.questions[0], correct: "16" }, results: [] },
    ],
  });
  assert.equal(assets.size(), 1, "equal immutable data reuses one reference");
});

test("legacy inline report data and missing asset errors retain their behavior", () => {
  const codec = new SnapshotCodec(new MemoryAssets());
  const legacy: Report = {
    title: "Legacy",
    date: "2026-01-01",
    ranks: [],
    rounds: [
      {
        question: {
          type: "rating",
          prompt: "Rate it",
          options: [],
          correct: [],
          seconds: 20,
          image,
        },
        results: [],
      },
    ],
  };
  assert.deepEqual(codec.decode<Report>(JSON.stringify(legacy)), legacy);
  assert.throws(
    () =>
      codec.decode<Report>(
        JSON.stringify({
          ...legacy,
          rounds: [
            {
              question: {
                ...legacy.rounds[0].question,
                image: `data:image/gif,${reference}`,
              },
              results: [],
            },
          ],
        }),
      ),
    /Missing asset/,
  );
});

// The previous Store format hashes the complete data URL, including its prefix.
test("distinct images and clips retain the previous quiz and report format", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "snapshot-codec-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  t.after(() => store.close());
  const codec = new SnapshotCodec(new MemoryAssets());
  const other = "data:image/png;base64,c2Vjb25k";
  const clip = "data:audio/wav;base64,c291bmQ=";
  const question = {
    type: "single" as const,
    prompt: "Synthetic",
    options: [],
    correct: [0],
    seconds: 20,
    image: other,
    clip,
  };
  const quiz: Quiz = {
    id: "format",
    title: "Format",
    theme: "#005050",
    music: false,
    image,
    questions: [question],
  };
  const report: Report = {
    title: "Report",
    date: "2026-01-01",
    ranks: [],
    rounds: [{ question, results: [] }],
  };
  const oldFormat = (value: Quiz | Report) =>
    JSON.stringify(value, (key, item) => {
      if ((key !== "image" && key !== "clip") || !item) return item;
      const [prefix] = item.split(",");
      return prefix + "," + createHash("sha256").update(item).digest("hex");
    });
  for (const snapshot of [quiz, report]) {
    const expected = oldFormat(snapshot);
    assert.equal(codec.encode(snapshot), expected);
    assert.equal(store.encode(snapshot), expected);
    assert.deepEqual(codec.decode(expected), snapshot);
    assert.deepEqual(store.decode(expected), snapshot);
  }
});
