// Sound files often say what they hold, such as the title, the artist and the
// cover. That can be the answer, and an assignment gives the file to a phone.

const textAt = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

// The notes stand before and after the sound, so they can go.
function withoutId3(bytes: Uint8Array) {
  const notes = textAt(bytes, bytes.length - 128, 3) === "TAG" ? 128 : 0;
  const sound = bytes.slice(0, bytes.length - notes);
  let start = 0;
  while (textAt(sound, start, 3) === "ID3") {
    const size = sound
      .subarray(start + 6, start + 10)
      .reduce((sum, n) => sum * 128 + n, 0);
    start += 10 + size + (sound[start + 5] & 0x10 ? 10 : 0);
    while (sound[start] === 0) start++;
  }
  if (!start || sound[start] === 0xff) return sound.subarray(start);
  // Something else comes before the sound. Leave the finding to the player.
  sound.fill(0, 10, start);
  return sound;
}

// The other formats point from one part to another, so nothing may move. Turn
// the notes into the empty space that each format has a name for.
function clear(
  bytes: Uint8Array,
  name: number,
  empty: string,
  start: number,
  end: number,
) {
  bytes.set(
    Array.from(empty, (letter) => letter.charCodeAt(0)),
    name,
  );
  bytes.fill(0, start, end);
}

function clearMp4(bytes: Uint8Array, at = 0, end = bytes.length) {
  const view = new DataView(bytes.buffer);
  while (at + 8 <= end) {
    const size = view.getUint32(at);
    const long = size === 1 && at + 16 <= end;
    const length =
      size === 0 ? end - at : long ? Number(view.getBigUint64(at + 8)) : size;
    if (length < 8) return;
    const next = Math.min(at + length, end);
    const name = textAt(bytes, at + 4, 4);
    if (name === "moov" || name === "trak") clearMp4(bytes, at + 8, next);
    if (name === "udta" || name === "meta")
      clear(bytes, at + 4, "free", at + 8, next);
    at = next;
  }
}

function clearWav(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer);
  for (let at = 12; at + 8 <= bytes.length;) {
    const name = textAt(bytes, at, 4);
    const next = at + 8 + view.getUint32(at + 4, true);
    // Some recorders never fill in how long the sound became.
    if (name === "data" && next === at + 8) return;
    if (!["fmt ", "data", "fact"].includes(name))
      clear(bytes, at, "JUNK", at + 8, next);
    at = next + (next % 2);
  }
}

function clearFlac(bytes: Uint8Array) {
  for (let at = 4, last = false; !last && at + 4 <= bytes.length;) {
    last = bytes[at] >= 0x80;
    const type = bytes[at] % 0x80;
    const size = bytes.subarray(at + 1, at + 4);
    const next = at + 4 + size.reduce((sum, n) => sum * 256 + n, 0);
    // The format of the sound and the table for finding a place in it.
    if (type !== 0 && type !== 3)
      clear(bytes, at, last ? "\x81" : "\x01", at + 4, next);
    at = next;
  }
}

export function withoutTags(file: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(file);
  const start = textAt(bytes, 0, 12);
  if (start.startsWith("RIFF")) clearWav(bytes);
  else if (start.startsWith("fLaC")) clearFlac(bytes);
  else if (start.slice(4, 8) === "ftyp") clearMp4(bytes);
  else return withoutId3(bytes);
  return bytes;
}
