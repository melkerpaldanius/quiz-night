import test from "node:test";
import assert from "node:assert/strict";
import { blank, validate } from "../src/quiz.ts";

function stored(image: string) {
  const question = { ...blank("rating"), prompt: "Nice?", image };
  const quiz = { id: "", title: "Photo", theme: "#005050", music: false };
  return validate({ ...quiz, questions: [question] }).questions[0].image;
}
const usual = (image: string) => {
  const [prefix, data] = image.split(",");
  return prefix + "," + Buffer.from(data, "base64").toString("base64");
};

test("a photo with stray last bits gets its usual encoding and keeps its bytes", () => {
  const gif = "data:image/gif;base64,R0lGODlh";
  for (const [tail, expected] of [
    ["AB==", "AA=="],
    ["Af==", "AQ=="],
    ["A/==", "Aw=="],
    ["AAB=", "AAA="],
    ["AA/=", "AA8="],
  ]) {
    assert.equal(stored(gif + tail), gif + expected);
    assert.equal(usual(gif + tail), gif + expected, "as Node encodes it");
  }
});

test("a photo in its usual encoding is left alone, with any padding", () => {
  for (const image of [
    "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
    "data:image/gif;base64,R0lGODlhAA==",
    "data:image/gif;base64,R0lGODlhAAA/",
    "data:image/png;base64,iVBORw0KGgo=",
    "data:image/jpeg;base64,/9j/4AAQ",
    "data:image/webp;base64,UklGRg==",
  ]) {
    assert.equal(usual(image), image, "a fair example");
    assert.equal(stored(image), image);
  }
});
