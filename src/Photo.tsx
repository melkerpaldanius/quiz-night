import { useRef, useState } from "react";
import { Picture } from "./Picture.tsx";
import { preparePhoto } from "./photoFile.ts";

type PhotoProps = {
  value?: string;
  label: string;
  invalid?: boolean;
  // On the button before there is a photo.
  empty?: string;
  run: (task: string, action: () => Promise<void>) => Promise<void>;
  change: (value?: string) => void;
};

function usePhotoFile({ change, run }: Pick<PhotoProps, "change" | "run">) {
  const input = useRef<HTMLInputElement>(null);
  // The picture that lost its movement, because another one can take its place.
  const [stopped, setStopped] = useState<string>();
  function accept(file?: File) {
    if (!file || input.current?.matches(":disabled")) return;
    void run("Preparing photo…", async () => {
      const { image, stopped } = await preparePhoto(file);
      change(image);
      setStopped(stopped ? image : undefined);
    });
  }
  return { input, stopped, accept };
}

export function Photo({
  value,
  label,
  invalid,
  empty = "＋ Photo",
  change,
  run,
}: PhotoProps) {
  const { input, stopped, accept } = usePhotoFile({ change, run });
  return (
    <div className="qe-photo">
      <input
        hidden
        type="file"
        ref={input}
        accept="image/jpeg,image/png,image/gif,image/webp"
        aria-label={label}
        onChange={(e) => {
          accept(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        title={label + " · click, drop or paste"}
        aria-label={"Choose " + label}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? "draft-issue" : undefined}
        onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          accept(e.dataTransfer.files[0]);
        }}
        onPaste={(e) => {
          e.preventDefault();
          accept(e.clipboardData.files[0]);
        }}
      >
        {value ? <Picture src={value} alt={label} /> : empty}
      </button>
      {value && (
        <button
          type="button"
          aria-label={"Remove " + label}
          onClick={() => change()}
        >
          ×
        </button>
      )}
      {value && stopped === value && (
        <small role="status">Stands still. GIFs over 1 MB do not move.</small>
      )}
    </div>
  );
}
