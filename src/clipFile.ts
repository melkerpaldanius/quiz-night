import { clipFormats, maxClip, soundType } from "./clip.ts";
import { asText } from "./photoFile.ts";
import { withoutTags } from "./soundTags.ts";

// Rounded up, so that a file that is only just too large does not say 1.0 MB.
const megabytes = (size: number) =>
  (Math.ceil((10 * size) / maxClip) / 10).toFixed(1) + " MB";

// Reading it as a sound also refuses a file that only claims to be one. Nothing
// is played, so it needs no click.
async function check(bytes: Uint8Array<ArrayBuffer>) {
  try {
    const context = new OfflineAudioContext(1, 1, 44100);
    await context.decodeAudioData(bytes.slice().buffer);
  } catch {
    throw Error("This file cannot be played. Choose another one.");
  }
}

const tooLarge = (size: number) =>
  Error(
    `Use a sound of up to 1 MB. This one has ${megabytes(size)}. Cut out the part that you need, or save it as an MP3.`,
  );

// Makes a file ready for a quiz, without its name and the title inside it.
export async function prepareClip(file: File) {
  // A title and a cover can take more than the sound, but not this much.
  if (file.size > 15 * maxClip) throw tooLarge(file.size);
  const read = await file.arrayBuffer().catch(() => {
    throw Error("Could not read the file. Choose it again.");
  });
  const bytes = withoutTags(new Uint8Array(read));
  const type = soundType(bytes);
  if (!type) throw Error(`Use ${clipFormats} for a sound clip.`);
  if (bytes.length > maxClip) throw tooLarge(bytes.length);
  await check(bytes);
  return asText(new Blob([bytes], { type }));
}
