import type { Answer } from "./types.ts";

// The rules of Find the spot. A position is [x, y] in whole shares of the
// photo's width and height, so that it means the same on every screen. The key
// is [x, y, radius, width, height]. Its last three are shares of the longer side
// of the photo, because a circle needs to know the shape that it lies on.
export const full = 10_000;

// A finger is wide. The circle is at least a tenth of the photo's longer side
// across, and at most as wide as that side.
export const smallest = 500;
export const largest = 5000;

const isShare = (n: unknown) =>
  Number.isInteger(n) && (n as number) >= 0 && (n as number) <= full;

// Array.from fills the holes of a list, which every() would skip.
const areShares = (a: unknown, count: number): a is number[] =>
  Array.isArray(a) && a.length === count && Array.from(a).every(isShare);

export const isSpot = (a: unknown): a is number[] => areShares(a, 2);

export function isArea(a: unknown): a is number[] {
  if (!areShares(a, 5)) return false;
  const [, , radius, width, height] = a;
  return (
    radius >= smallest &&
    radius <= largest &&
    Math.min(width, height) > 0 &&
    Math.max(width, height) === full
  );
}

// Whole numbers all the way, so the edge is exact. It belongs to the circle.
export function isInside(key: Answer, answer: Answer) {
  if (!isArea(key) || !isSpot(answer)) return false;
  const [x, y, radius, width, height] = key;
  const across = (answer[0] - x) * width;
  const down = (answer[1] - y) * height;
  return across ** 2 + down ** 2 <= (radius * full) ** 2;
}

const within = (n: number, low: number, high: number) =>
  Math.round(Math.min(high, Math.max(low, n)));

// Where a tap at so many pixels is, on a photo of this size on screen.
export const shareOf = (at: number, size: number) =>
  size > 0 ? within((at / size) * full, 0, full) : 0;

// A circle on a photo of so many pixels.
export function areaAt(
  [x, y]: number[],
  radius: number,
  width: number,
  height: number,
) {
  const longer = Math.max(width, height);
  const side = (pixels: number) => within((pixels / longer) * full, 1, full);
  return resize([x, y, radius, side(width), side(height)], radius);
}

export function resize([x, y, , width, height]: number[], radius: number) {
  return [x, y, within(radius, smallest, largest), width, height];
}

const arrows = new Map([
  ["ArrowLeft", [-1, 0]],
  ["ArrowRight", [1, 0]],
  ["ArrowUp", [0, -1]],
  ["ArrowDown", [0, 1]],
]);

// Where a key moves a mark, or nothing for a key that moves none.
export function nudge([x, y]: number[], key: string, far: boolean) {
  const arrow = arrows.get(key);
  if (!arrow) return;
  const step = full / (far ? 20 : 100);
  return [
    within(x + arrow[0] * step, 0, full),
    within(y + arrow[1] * step, 0, full),
  ];
}

// Also names the middle of a circle, because a key starts with it.
export function describeSpot([x, y]: number[]) {
  if (x === undefined || y === undefined) return "";
  const percent = (share: number) => Math.round(share / (full / 100)) + "%";
  return `${percent(x)} from left, ${percent(y)} from top`;
}

export type Spots = { area?: Answer; mine?: Answer; marks?: Answer[] };

// What the picture says to those who cannot see it.
export function describeArea({ area, mine, marks }: Spots) {
  return [
    isArea(area) && `The right spot is ${describeSpot(area)}.`,
    isSpot(mine) && `Your mark is ${describeSpot(mine)}.`,
    marks && marks.length + (marks.length === 1 ? " mark." : " marks."),
  ]
    .filter(Boolean)
    .join(" ");
}
