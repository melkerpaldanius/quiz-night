// Sounds made in code, so that no recording has to be kept with the tests.
type Chunk = [name: string, content: Buffer];

export function riff(chunks: Chunk[]) {
  const parts = chunks.map(([name, content]) => {
    const head = Buffer.alloc(8);
    head.write(name, "latin1");
    head.writeUInt32LE(content.length, 4);
    const pad = Buffer.alloc(content.length % 2);
    return Buffer.concat([head, content, pad]);
  });
  const body = Buffer.concat([Buffer.from("WAVE"), ...parts]);
  const head = Buffer.alloc(8);
  head.write("RIFF");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

const rate = 8000;
export const format = () => {
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); // Plain samples,
  fmt.writeUInt16LE(1, 2); // one channel,
  fmt.writeUInt32LE(rate, 4);
  fmt.writeUInt32LE(rate, 8);
  fmt.writeUInt16LE(1, 12); // one byte each,
  fmt.writeUInt16LE(8, 14); // of eight bits.
  return fmt;
};

// A soft tone. The pitch tells two sounds apart.
export function wav(seconds = 1, pitch = 440, extra: Chunk[] = []) {
  const samples = Buffer.alloc(Math.round(rate * seconds));
  for (let i = 0; i < samples.length; i++)
    samples[i] = 128 + 40 * Math.sin((2 * Math.PI * pitch * i) / rate);
  return riff([["fmt ", format()], ...extra, ["data", samples]]);
}

// Silence, in frames of 26 milliseconds whose sizes follow from their header.
export function mp3(frames = 40) {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0xc4]);
  return Buffer.concat(Array(frames).fill(frame));
}

export const soundUrl = (type: string, bytes: Uint8Array) =>
  `data:audio/${type};base64,` + Buffer.from(bytes).toString("base64");
