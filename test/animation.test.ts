import test from "node:test";
import assert from "node:assert/strict";
import { isAnimatedGif, isGif, photoSharpness } from "../src/animation.ts";
import { gif } from "./gif.ts";

test("a GIF moves when it has more than one frame", () => {
  for (const [frames, moves] of [
    [0, false],
    [1, false],
    [2, true],
    [9, true],
  ] as const)
    assert.equal(isAnimatedGif(gif(frames)), moves, frames + " frames");
  // The comment is full of bytes that look like frames.
  assert.equal(isAnimatedGif(gif(1, { padding: 5000 })), false);
  assert.equal(isAnimatedGif(gif(2, { padding: 5000 })), true);
});

test("other files and broken ones do not move, and end the search", () => {
  const whole = gif(2);
  for (let length = 0; length < whole.length; length++)
    assert.equal(typeof isAnimatedGif(whole.subarray(0, length)), "boolean");
  assert.equal(isAnimatedGif(Buffer.from("GIF89a")), false);
  assert.equal(isAnimatedGif(Buffer.from("PNG or something else")), false);
  assert.equal(isAnimatedGif(Buffer.alloc(100_000, 0x2c)), false);
});

test("a GIF is known by its data or by its address in a live game", () => {
  assert.equal(isGif("data:image/gif;base64,R0lG"), true);
  assert.equal(isGif("/photos/0b6e.gif"), true);
  for (const src of ["data:image/png;base64,iVBO", "/photos/0b6e", undefined])
    assert.equal(isGif(src), false);
});

test("the question photo is sharp for the last quarter, even on a short timer", () => {
  for (const length of [5000, 20000, 300000]) {
    assert.equal(photoSharpness(length + 1, length), 0);
    assert.equal(photoSharpness(length, length), 0);
    assert.equal(photoSharpness(length * 0.625, length), 0.5);
    assert.equal(photoSharpness(length / 4, length), 1);
    assert.equal(photoSharpness(-1, length), 1);
  }
});
