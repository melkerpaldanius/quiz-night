import { useState } from "react";
import { memeSeconds } from "./meme.ts";
import type { Meme as MemeData } from "./types.ts";
import "./meme.css";

// Plays once and then leaves the page. A photo that cannot load never shows,
// so a broken file does not disturb the results.
export function Meme({ meme, delay = 0 }: { meme: MemeData; delay?: number }) {
  const [state, set] = useState<"loading" | "playing" | "done">("loading");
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
        <img
          src={meme.image}
          alt=""
          onLoad={() => set("playing")}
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
      <Meme key={replays} meme={meme} delay={replays ? 0 : 1.5} />
      <button className="secondary" onClick={() => set(replays + 1)}>
        Replay meme
      </button>
    </>
  );
}
