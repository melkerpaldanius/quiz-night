import type { Question } from "./types.ts";

// The largest sound a question can have. As text it takes a third more, so a
// quiz of 8 MB has room for five of them.
export const maxClip = 1024 * 1024;
export const clipFormats = "MP3, M4A, AAC, WAV or FLAC";

// What Chrome, Safari and Firefox can all play, and how such a file starts.
const starts: Record<string, RegExp> = {
  "audio/mpeg": /^(?:ID3|\xff[\xe2\xe3\xf2\xf3\xfa\xfb])/,
  "audio/aac": /^\xff[\xf0\xf1\xf8\xf9]/,
  "audio/mp4": /^[^]{4}ftyp(?:M4|mp4|iso|dash)/,
  "audio/wav": /^RIFF[^]{4}WAVE/,
  "audio/flac": /^fLaC/,
};

const typeOf = (start: string) =>
  Object.keys(starts).find((type) => starts[type].test(start));

// Goes by the content, because names and what a system makes of them differ.
export const soundType = (bytes: Uint8Array) =>
  typeOf(String.fromCharCode(...bytes.subarray(0, 12)));

const pattern = /^data:(audio\/[a-z0-9]+);base64,([A-Za-z0-9+/]+={0,2})$/;

export function isClip(text: string) {
  const [, type, data] = pattern.exec(text) ?? [];
  // Sixteen letters hold the first twelve bytes.
  return (
    !!data && data.length % 4 === 0 && typeOf(atob(data.slice(0, 16))) === type
  );
}

export function fitsClip(text: string) {
  const data = text.slice(text.indexOf(",") + 1).replace(/=+$/, "");
  return Math.floor((data.length * 3) / 4) <= maxClip;
}

// For everyone who only hears it from the shared screen.
export function withoutClip({ clip: _, ...question }: Question): Question {
  return question;
}
