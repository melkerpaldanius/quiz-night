import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { checksum } from "./quizVersion.ts";
import type { SnapshotAssets } from "./snapshotCodec.ts";

export class LocalSnapshotAssets implements SnapshotAssets {
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
    mkdirSync(directory, { recursive: true });
  }

  put(dataUrl: string): string {
    const data = dataUrl.split(",")[1];
    const reference = checksum(dataUrl);
    const path = join(this.directory, reference);
    if (
      !existsSync(path) ||
      !readFileSync(path).equals(Buffer.from(data, "base64"))
    ) {
      const partial = path + ".partial";
      try {
        writeFileSync(partial, Buffer.from(data, "base64"), { flush: true });
        renameSync(partial, path);
      } catch (error) {
        rmSync(partial, { force: true });
        throw error;
      }
    }
    return reference;
  }

  get(reference: string, prefix: string): string {
    return (
      prefix + "," + readFileSync(join(this.directory, reference), "base64")
    );
  }
}
