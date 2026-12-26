import { PNG } from "pngjs";

// A real photo of a given shape, with another color in each quarter.
export function photo(width: number, height: number) {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    const right = i % width >= width / 2;
    const low = Math.floor(i / width) >= height / 2;
    png.data.set([right ? 220 : 60, low ? 200 : 90, 140, 255], i * 4);
  }
  return "data:image/png;base64," + PNG.sync.write(png).toString("base64");
}

// A photo to point at. Its box has a style once the photo has loaded and given
// it a shape. Measured earlier, a place in it can end up beside the photo.
export const spotBox = ".spot[style]";

export const wide = photo(120, 60);
export const tall = photo(60, 120);
