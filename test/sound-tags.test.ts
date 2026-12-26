import test from "node:test";
import assert from "node:assert/strict";
import { soundType } from "../src/clip.ts";
import { withoutTags } from "../src/soundTags.ts";
import { format, mp3, riff, wav } from "./sound.ts";

// A file often says what it holds, such as the title and the artist of a song.
// In an assignment that would be the answer.
const secret = "Waterloo by ABBA";
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
const clean = (bytes: Uint8Array) => {
  const before = Buffer.from(bytes);
  const after = withoutTags(bytes);
  assert.ok(before.equals(bytes), "the file itself is left alone");
  assert.ok(!text(after).includes(secret));
  assert.equal(soundType(after), soundType(bytes));
  return Buffer.from(after);
};

const id3 = (size: number, { flags = 0, padding = 0 } = {}) => {
  const body = Buffer.alloc(size - padding, secret);
  const length = [21, 14, 7, 0].map((shift) => (size >> shift) & 0x7f);
  const head = Buffer.from([...Buffer.from("ID3"), 4, 0, flags, ...length]);
  const foot = flags & 0x10 ? Buffer.alloc(10, "3DI") : Buffer.alloc(0);
  return Buffer.concat([head, body, Buffer.alloc(padding), foot]);
};

test("an MP3 loses its title, its cover and the space they took", () => {
  const sound = mp3(3);
  const old = Buffer.alloc(128, " ");
  old.write("TAG" + secret);
  assert.ok(clean(Buffer.concat([id3(300), sound])).equals(sound));
  assert.ok(clean(Buffer.concat([id3(5000), sound, old])).equals(sound));
  assert.ok(clean(Buffer.concat([sound, old])).equals(sound));
  const foot = id3(300, { flags: 0x10, padding: 50 });
  assert.ok(clean(Buffer.concat([foot, sound])).equals(sound));
  assert.ok(clean(sound).equals(sound));
  assert.ok(clean(Buffer.concat([id3(300), id3(40), sound])).equals(sound));
  // Some files have something else before the sound, which a player skips.
  const other = clean(Buffer.concat([id3(300), Buffer.from("?!"), sound]));
  assert.ok(other.subarray(-sound.length).equals(sound));
});

const box = (name: string, ...content: Buffer[]) => {
  const body = Buffer.concat(content);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8);
  head.write(name, 4, "latin1");
  return Buffer.concat([head, body]);
};
const words = Buffer.from(secret);

test("an M4A loses its title and keeps every other byte in its place", () => {
  const file = (udta: string, meta: string, note: Buffer) => [
    box("ftyp", Buffer.from("M4A \0\0\0\0")),
    box(
      "moov",
      box("mvhd", Buffer.alloc(20, 1)),
      box("trak", box("mdia", Buffer.alloc(30, 2)), box(udta, note)),
      box(udta, box(meta, note)),
    ),
    box(meta, note),
    box("mdat", Buffer.alloc(50, 3)),
  ];
  const bytes = Buffer.concat(file("udta", "meta", words));
  // Other places in the file point at the sound, so nothing may move.
  const blank = Buffer.alloc(words.length);
  const inner = Buffer.alloc(words.length + 8);
  const expected = Buffer.concat([
    file("free", "free", blank)[0],
    box(
      "moov",
      box("mvhd", Buffer.alloc(20, 1)),
      box("trak", box("mdia", Buffer.alloc(30, 2)), box("free", blank)),
      box("free", inner),
    ),
    box("free", blank),
    box("mdat", Buffer.alloc(50, 3)),
  ]);
  assert.ok(clean(bytes).equals(expected));
});

test("a WAV keeps its format and its sound, and nothing else", () => {
  const samples = Buffer.alloc(9, 7);
  const file = (name: string, note: Buffer) =>
    riff([
      [name, note],
      ["fmt ", format()],
      [name, note],
      ["data", samples],
      [name, note],
    ]);
  const odd = Buffer.from(secret + "!");
  assert.equal(odd.length % 2, 1);
  const expected = file("JUNK", Buffer.alloc(odd.length));
  for (const name of ["LIST", "id3 ", "bext"])
    assert.ok(clean(file(name, odd)).equals(expected), name);
  assert.ok(clean(wav(0.01)).equals(wav(0.01)));
  // A recorder that was stopped halfway did not say how long the sound is.
  const endless = wav(0.01);
  endless.writeUInt32LE(0, 40);
  assert.ok(clean(endless).equals(endless));
});

test("a FLAC keeps the blocks that a player needs", () => {
  const block = (type: number, content: Buffer) =>
    Buffer.concat([Buffer.from([type, 0, 0, content.length]), content]);
  const file = (comment: number, last: number, note: Buffer) =>
    Buffer.concat([
      Buffer.from("fLaC"),
      block(0, Buffer.alloc(34, 1)),
      block(comment, note),
      block(3, Buffer.alloc(18, 2)),
      block(last, note),
      Buffer.from([0xff, 0xf8, 1, 2, 3, 4]),
    ]);
  const expected = file(1, 0x81, Buffer.alloc(words.length));
  assert.ok(clean(file(4, 0x86, words)).equals(expected));
});

test("a file that is cut off or makes no sense does not get stuck", () => {
  const files = [
    Buffer.concat([id3(300), mp3(1)]),
    Buffer.concat([
      box("ftyp", Buffer.from("M4A ")),
      box("moov", box("udta", words)),
      box("free", Buffer.alloc(4)),
    ]),
    wav(0.01, 440, [["LIST", words]]),
    Buffer.from("fLaC\x04\0\0\x10" + secret + "\x81\0\0\x04"),
  ];
  for (const file of files)
    for (let length = 0; length <= file.length; length++) {
      const part = file.subarray(0, length);
      assert.ok(withoutTags(part).length <= length);
    }
  // Sizes of zero and of more than there is.
  for (const size of [0, 1, 4, 0xffffffff]) {
    const bytes = Buffer.concat([
      box("ftyp", Buffer.from("M4A ")),
      box("moov", Buffer.alloc(40)),
    ]);
    bytes.writeUInt32BE(size, 12);
    assert.equal(withoutTags(bytes).length, bytes.length);
  }
  const other = Buffer.from("OggS and more");
  assert.ok(Buffer.from(withoutTags(other)).equals(other));
});
