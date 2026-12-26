import { useRef } from "react";
import { clipFormats } from "./clip.ts";
import { ClipButton } from "./Clip.tsx";
import { prepareClip } from "./clipFile.ts";
import type { Question } from "./types.ts";

type Props = {
  state: {
    q: Question;
    update: (patch: Partial<Question>) => void;
    run: (task: string, action: () => Promise<void>) => Promise<void>;
  };
};

export function ClipFields({ state }: Props) {
  const { q, update, run } = state;
  const { clip } = q;
  const input = useRef<HTMLInputElement>(null);
  function accept(file?: File) {
    if (!file || input.current?.matches(":disabled")) return;
    void run("Preparing sound…", async () =>
      update({ clip: await prepareClip(file) }),
    );
  }
  return (
    <div
      className="qe-clip"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        accept(e.dataTransfer.files[0]);
      }}
    >
      <input
        hidden
        type="file"
        ref={input}
        accept="audio/*,.mp3,.m4a,.aac,.wav,.flac"
        aria-label="Sound clip"
        onChange={(e) => {
          accept(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="row">
        <button
          type="button"
          className="secondary"
          onClick={() => input.current?.click()}
        >
          {clip ? "Replace sound clip" : "Add sound clip"}
        </button>
        {clip && <ClipButton src={clip} />}
        {clip && (
          <button
            type="button"
            className="secondary"
            onClick={() => update({ clip: undefined })}
          >
            Remove sound clip
          </button>
        )}
      </div>
      <small>
        Plays on the shared screen when the question opens. Phones stay silent.
        Choose or drop {clipFormats}, up to 1 MB.
      </small>
    </div>
  );
}
