export const isGif = (src?: string) =>
  !!src && /^data:image\/gif;|\.gif$/.test(src);

// Whether a GIF has more than one frame. Walks from block to block, because the
// bytes that start a frame can also appear inside the data of a picture.
export function isAnimatedGif(bytes: Uint8Array) {
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== "GIF8") return false;
  const colors = (flags: number) =>
    flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0;
  function afterData(at: number) {
    while (bytes[at]) at += bytes[at] + 1;
    return at + 1;
  }
  let at = 13 + colors(bytes[10]);
  for (let frames = 0; at < bytes.length;) {
    if (bytes[at] === 0x21) at = afterData(at + 2);
    else if (bytes[at] === 0x2c) {
      if (++frames > 1) return true;
      at = afterData(at + 11 + colors(bytes[at + 9]));
    } else return false;
  }
  return false;
}

// A reconnect joins the same point on the server's timeline.
export function photoSharpness(leftMs: number, totalMs: number) {
  return Math.min(1, Math.max(0, (totalMs - leftMs) / (totalMs * 0.75)));
}
