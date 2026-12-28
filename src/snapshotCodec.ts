import { normalizeNumberKey } from "./scoring.ts";
import type { Quiz, Report } from "./types.ts";

export interface SnapshotAssets {
  put(dataUrl: string): string;
  get(reference: string, prefix: string): string;
}

export const isSnapshotFile = (key: string) =>
  key === "image" || key === "clip";

export class SnapshotCodec {
  private readonly assets: SnapshotAssets;

  constructor(assets: SnapshotAssets) {
    this.assets = assets;
  }

  encode(snapshot: Quiz | Report): string {
    return JSON.stringify(snapshot, (key, value) => {
      if (!isSnapshotFile(key) || !value) return value;
      const [prefix] = value.split(",");
      return prefix + "," + this.assets.put(value);
    });
  }

  decode<T extends Quiz | Report>(body: string): T {
    return JSON.parse(body, (key, value) => {
      if (value?.type === "number" && typeof value.correct === "string")
        value.correct = normalizeNumberKey(value.correct);
      if (!isSnapshotFile(key)) return value;
      const [prefix, reference] = value.split(",");
      // The first release stored photos inline in assignments and reports.
      if (!/^[a-f0-9]{64}$/.test(reference)) {
        if (
          /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(
            value,
          )
        )
          return value;
        throw Error("Invalid photo reference");
      }
      return this.assets.get(reference, prefix);
    }) as T;
  }
}
