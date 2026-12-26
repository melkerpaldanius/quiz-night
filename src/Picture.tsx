import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { isGif } from "./animation.ts";

// An image that never reached the page has not moved on from its first frame.
async function firstFrame(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  return canvas.toDataURL();
}

// Each photo says what it shows, or "" when the words beside it already do.
type Props = ImgHTMLAttributes<HTMLImageElement> & { alt: string };

// A photo from a quiz. A GIF stands still for those who asked for less motion.
export function Picture({ src, ...rest }: Props) {
  const [still, set] = useState({ of: "", src: "" });
  const moves =
    isGif(src) && matchMedia("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => {
    if (!src || !moves) return;
    let current = true;
    void firstFrame(src)
      // A broken file fails in the image itself, like any other photo.
      .catch(() => src)
      .then((frame) => {
        if (current) set({ of: src, src: frame });
      });
    return () => {
      current = false;
    };
  }, [src, moves]);
  const waiting = moves && still.of !== src;
  return <img {...rest} src={waiting ? undefined : moves ? still.src : src} />;
}
