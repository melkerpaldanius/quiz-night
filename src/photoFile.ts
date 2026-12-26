import { isAnimatedGif } from "./animation.ts";

// The largest GIF that is kept as it is. A quiz can be 8 MB as text, which adds
// a third to every photo.
const maxGif = 1024 * 1024;
const maxText = 2_000_000;

export const asText = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error("Could not read the file."));
    reader.readAsDataURL(file);
  });

function draw(bitmap: ImageBitmap, edge: number) {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(scale * bitmap.width));
  canvas.height = Math.max(1, Math.round(scale * bitmap.height));
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

// Whether the background of the page shines through anywhere.
export function isSeeThrough(context: CanvasRenderingContext2D) {
  const { width, height } = context.canvas;
  const { data } = context.getImageData(0, 0, width, height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
  return false;
}

function still(bitmap: ImageBitmap) {
  for (let edge = 1200; ; edge *= 0.75) {
    const { canvas, context } = draw(bitmap, edge);
    if (!isSeeThrough(context)) return canvas.toDataURL("image/jpeg", 0.82);
    // A browser that cannot write WebP gives a PNG, which can be much larger.
    const text = canvas.toDataURL("image/webp", 0.82);
    if (text.length <= maxText || edge < 100) return text;
  }
}

// Makes a file small enough for a quiz. Says so when a GIF loses its motion.
export async function preparePhoto(file: File) {
  if (
    !/^image\/(png|jpeg|webp|gif)$/i.test(file.type) ||
    file.size > 15 * 1024 * 1024
  )
    throw Error("Use a PNG, JPG, GIF or WebP up to 15 MB.");
  const moves =
    /gif$/i.test(file.type) &&
    isAnimatedGif(new Uint8Array(await file.arrayBuffer()));
  // Reading it as a picture also refuses a file that only claims to be one.
  const bitmap = await createImageBitmap(file);
  try {
    if (moves && file.size <= maxGif) return { image: await asText(file) };
    return { image: still(bitmap), stopped: moves };
  } finally {
    bitmap.close();
  }
}
