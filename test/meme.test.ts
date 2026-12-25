import test from "node:test";
import assert from "node:assert/strict";
import { memeMotions, memeSeconds, withoutMeme } from "../src/meme.ts";
import { item } from "./question.ts";

test("a meme stays longer when there is more to read", () => {
  assert.equal(memeSeconds(""), 6);
  assert.equal(memeSeconds("x".repeat(60)), 9);
  assert.equal(memeSeconds("x".repeat(120)), 12);
});

test("a question without its meme keeps everything else and leaves the original alone", () => {
  const plain = item(3);
  const meme = { image: "/m", text: "Told you so", motion: "pop" as const };
  const question = { ...plain, meme };
  assert.deepEqual(withoutMeme(question), plain);
  assert.ok(!("meme" in withoutMeme(question)));
  assert.deepEqual(question.meme, meme);
  assert.deepEqual(withoutMeme(plain), plain);
});

test("there are three ways to move", () => {
  assert.deepEqual(Object.keys(memeMotions), ["glide", "pop", "bounce"]);
});
