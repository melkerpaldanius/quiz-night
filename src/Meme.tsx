import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { memeDelay, memeSeconds } from "./meme.ts";
import { isSeeThrough } from "./photoFile.ts";
import { Picture } from "./Picture.tsx";
import type { Meme as MemeData } from "./types.ts";
import "./meme.css";

// A picture with a see-through background needs no frame around it.
function isCutout(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 48;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0, 48, 48);
  return isSeeThrough(context);
}

// Plays once and then leaves the page. A photo that cannot load never shows,
// so a broken file does not disturb the results.
export function Meme({ meme, delay = 0 }: { meme: MemeData; delay?: number }) {
  const [state, set] = useState<"loading" | "playing" | "done">("loading");
  const [cutout, setCutout] = useState(false);
  if (state === "done") return null;
  return (
    <div className="meme-stage">
      <figure
        className="meme"
        data-motion={meme.motion}
        data-playing={state === "playing" || undefined}
        style={{
          animationDuration: memeSeconds(meme.text) + "s",
          animationDelay: delay + "s",
        }}
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget) set("done");
        }}
      >
        <Picture
          src={meme.image}
          alt=""
          data-cutout={cutout || undefined}
          onLoad={(e) => {
            setCutout(isCutout(e.currentTarget));
            set("playing");
          }}
          onError={() => set("done")}
        />
        {meme.text && <figcaption>{meme.text}</figcaption>}
      </figure>
    </div>
  );
}

// Beside the host controls. The room reads the results before the meme starts.
export function LiveMeme({ meme }: { meme: MemeData }) {
  const [replays, set] = useState(0);
  return (
    <>
      <Meme key={replays} meme={meme} delay={replays ? 0 : memeDelay} />
      <button
        className="secondary replay-meme"
        aria-label="Replay meme"
        onClick={() => set(replays + 1)}
      >
        <RotateCcw size={18} aria-hidden />
        <span>Replay meme</span>
      </button>
    </>
  );
}
