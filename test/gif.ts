// A GIF with a red and then a blue pixel. Padding makes the file as large as a
// test needs, in a comment that every reader skips.
export function gif(frames: number, { padding = 0 } = {}) {
  const bytes = [
    ...Buffer.from("GIF89a"),
    ...[1, 0, 1, 0, 0x80, 0, 0], // One pixel, and a table of two colors.
    ...[255, 0, 0, 0, 0, 255],
    ...[0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0"), 3, 1, 0, 0, 0],
  ];
  for (let i = 0; i < frames; i++)
    bytes.push(
      ...[0x21, 0xf9, 4, 0, 10, 0, 0, 0],
      ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0],
      ...[2, 2, i % 2 ? 0x4c : 0x44, 1, 0],
    );
  const block = Buffer.alloc(256, 0x2c);
  block[0] = 255;
  const comment = Array(Math.ceil(padding / 256)).fill(block);
  return Buffer.concat([
    Buffer.from(bytes),
    ...(comment.length
      ? [Buffer.from([0x21, 0xfe]), ...comment, Buffer.from([0])]
      : []),
    Buffer.from([0x3b]),
  ]);
}
