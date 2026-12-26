import { randomUUID } from "node:crypto";
import { isGif } from "./animation.ts";
import type { Question } from "./types.ts";

// Only publish photos and sounds that this game has shown. Never serve the storage folder.
export class LivePhotos {
  private urls = new Map<string, string>();
  private assets = new Map<string, { type: string; bytes: Buffer }>();
  publish(image?: string) {
    if (!image) return;
    const cached = this.urls.get(image);
    if (cached) return cached;
    // The address tells a GIF apart, so that a screen can keep it still.
    const id = randomUUID() + (isGif(image) ? ".gif" : "");
    const [prefix, data] = image.split(",");
    const url = "/photos/" + id;
    this.assets.set(id, {
      type: prefix.slice(5, -7),
      bytes: Buffer.from(data, "base64"),
    });
    this.urls.set(image, url);
    return url;
  }
  present(q: Question): Question {
    const { clip, meme } = q;
    return {
      ...q,
      ...(meme && { meme: { ...meme, image: this.publish(meme.image) } }),
      ...(clip && { clip: this.publish(clip) }),
      image: this.publish(q.image),
      options: q.options.map((o) => ({ ...o, image: this.publish(o.image) })),
    };
  }
  get(key: string) {
    return this.assets.get(key);
  }
  clear() {
    this.urls.clear();
    this.assets.clear();
  }
}
