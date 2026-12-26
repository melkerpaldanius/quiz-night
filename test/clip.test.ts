import test from "node:test";
import assert from "node:assert/strict";
import { isClip, maxClip, soundType, withoutClip } from "../src/clip.ts";
import {
  changeQuestionType,
  copyQuestion,
  duplicateQuiz,
  isUntouched,
} from "../src/draft.ts";
import { mixAnswers } from "../src/mix.ts";
import { blank, validate } from "../src/quiz.ts";
import { kinds } from "../src/types.ts";
import { item } from "./question.ts";
import { mp3, soundUrl, wav } from "./sound.ts";

const clip = soundUrl("wav", wav(0.01));
const box = (brand: string) =>
  Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftyp" + brand)]);
const quiz = (patch: object = {}) => ({
  id: "",
  title: "Name that tune",
  theme: "#005050",
  music: false,
  questions: [
    { ...blank("text"), prompt: "Which song?", correct: "Waterloo", ...patch },
  ],
});

test("the first bytes tell which sound it is, whatever the file is called", () => {
  const sounds: [string | undefined, Uint8Array][] = [
    ["audio/wav", wav(0.01)],
    ["audio/mpeg", mp3(1)],
    ["audio/mpeg", Buffer.from("ID3\x04\0\0\0\0\0\0")],
    ["audio/mpeg", Buffer.from([0xff, 0xf3, 0x40, 0xc0])],
    ["audio/aac", Buffer.from([0xff, 0xf1, 0x50, 0x80])],
    ["audio/aac", Buffer.from([0xff, 0xf9, 0x50, 0x80])],
    ["audio/mp4", box("M4A ")],
    ["audio/mp4", box("mp42")],
    ["audio/mp4", box("isom")],
    ["audio/flac", Buffer.from("fLaC\0\0\0\x22")],
    // Not every browser plays these, and some are no sound at all.
    [undefined, Buffer.from("OggS\0\x02\0\0\0\0\0\0")],
    [undefined, Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0])],
    [undefined, Buffer.from("FORM\0\0\0\0AIFF")],
    [undefined, Buffer.from("RIFF\0\0\0\0WEBPVP8 ")],
    [undefined, box("heic")],
    [undefined, box("avif")],
    [undefined, Buffer.from([0xff, 0xd8, 0xff, 0xe0])],
    [undefined, Buffer.from([0xff, 0xff, 0xff, 0xff])],
    [undefined, Buffer.from("MThd\0\0\0\x06")],
    [undefined, Buffer.from("What a lovely tune")],
    [undefined, Buffer.alloc(0)],
  ];
  for (const [type, bytes] of sounds)
    assert.equal(soundType(bytes), type, Buffer.from(bytes).toString("latin1"));
});

test("a clip needs a known type that matches its first bytes", () => {
  for (const good of [clip, soundUrl("mpeg", mp3(1))])
    assert.equal(isClip(good), true, good.slice(0, 40));
  const data = clip.split(",")[1];
  for (const bad of [
    "",
    "https://example.com/tune.mp3",
    "/photos/tune",
    data,
    soundUrl("mpeg", wav(0.01)),
    soundUrl("wav", mp3(1)),
    soundUrl("ogg", wav(0.01)),
    soundUrl("x-wav", wav(0.01)),
    "data:audio/wav," + data,
    "data:audio/wav;base64,",
    clip + "\n",
    clip + "A",
    clip.replace("data:audio", "data:image"),
    "data:audio/wav;codecs=1;base64," + data,
    "data:audio/wav;base64,not a sound",
  ])
    assert.equal(isClip(bad), false, bad.slice(0, 60));
});

test("a quiz keeps its clips, on every type of question", () => {
  for (const type of kinds)
    assert.equal(changeQuestionType({ ...blank(), clip }, type).clip, clip);
  const whole = quiz({ clip });
  assert.deepEqual(validate(whole), whole);
  assert.deepEqual(validate(JSON.parse(JSON.stringify(whole))), whole);
  assert.equal(duplicateQuiz(whole).questions[0].clip, clip);
  assert.equal(copyQuestion(whole.questions, 0)[1].clip, clip);
  assert.equal(mixAnswers({ ...item(3), clip }).clip, clip);
});

test("a title card asks nothing, so it has no sound", () => {
  const card = { ...blank("title"), prompt: "Round 2: Music" };
  const [question] = quiz({ clip }).questions;
  const mixed = { ...quiz(), questions: [{ ...card, clip }, question] };
  assert.deepEqual(validate(mixed).questions, [card, question]);
});

test("a quiz without clips is the same as before, to the letter", () => {
  // As version 1.1.0 saved it.
  const old =
    '{"id":"old","title":"Name that tune","theme":"#005050","music":false,"questions":[{"type":"text","prompt":"Which song?","options":[],"correct":"Waterloo","seconds":20}]}';
  assert.equal(JSON.stringify(validate(JSON.parse(old))), old);
  const removed = { ...quiz({ clip: undefined }), id: "old" };
  assert.equal(JSON.stringify(validate(removed)), old);
});

test("a clip can be 1 MB, and a broken or larger one is explained", () => {
  const padded = (length: number) => {
    const bytes = Buffer.alloc(length);
    bytes.set(wav(0.01));
    return soundUrl("wav", bytes);
  };
  assert.equal(maxClip, 1024 * 1024);
  const largest = quiz({ clip: padded(maxClip) });
  assert.deepEqual(validate(largest), largest);
  assert.throws(() => validate(quiz({ clip: padded(maxClip + 1) })), /1 MB/);
  for (const wrong of [
    "tune.mp3",
    soundUrl("ogg", Buffer.from("OggS")),
    soundUrl("mpeg", wav(0.01)),
    7,
  ])
    assert.throws(() => validate(quiz({ clip: wrong })), /^Error: questions 1/);
  assert.throws(
    () => validate(quiz({ clip: "tune.mp3" })),
    /MP3, M4A, AAC, WAV or FLAC/,
  );
});

test("a clip with stray last bits gets its usual encoding, like a photo", () => {
  const stray = "data:audio/wav;base64,UklGRgAAAABXQVZFAB==";
  const [question] = validate(quiz({ clip: stray })).questions;
  assert.equal(question.clip, "data:audio/wav;base64,UklGRgAAAABXQVZFAA==");
});

test("too many clips do not fit in a quiz", () => {
  const large = soundUrl("wav", Buffer.concat([wav(0.01), Buffer.alloc(1e6)]));
  const several = (count: number) => {
    const [question] = quiz({ clip: large }).questions;
    return { ...quiz(), questions: Array(count).fill(question) };
  };
  assert.equal(validate(several(5)).questions.length, 5);
  assert.throws(() => validate(several(6)), /too large.*sound clips/);
});

test("a question without its clip keeps the rest and leaves the original alone", () => {
  const question = { ...item(3), clip };
  assert.deepEqual(withoutClip(question), item(3));
  assert.equal(question.clip, clip);
  assert.deepEqual(withoutClip(item(3)), item(3));
});

test("a draft with nothing but a clip is worth keeping", () => {
  assert.equal(isUntouched([blank()]), true);
  assert.equal(isUntouched([{ ...blank(), clip }]), false);
});
