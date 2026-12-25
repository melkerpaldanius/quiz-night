import { useRef, useState } from "react";
import { Picture } from "./Picture.tsx";
import { preparePhoto } from "./photoFile.ts";

type PhotoProps = {
  value?: string;
  label: string;
  invalid?: boolean;
  run: (task: string, action: () => Promise<void>) => Promise<void>;
  change: (value?: string) => void;
};

function usePhotoFile({ change, run }: Pick<PhotoProps, "change" | "run">) {
  const input = useRef<HTMLInputElement>(null);
  const [stopped, setStopped] = useState(false);
  function accept(file?: File) {
    if (!file || input.current?.matches(":disabled")) return;
    run("Preparing photo…", async () => {
      const { image, stopped } = await preparePhoto(file);
      change(image);
      setStopped(!!stopped);
    });
  }
  function remove() {
    change();
    setStopped(false);
  }
  return { input, stopped, accept, remove };
}

export function Photo({ value, label, invalid, change, run }: PhotoProps) {
  const { input, stopped, accept, remove } = usePhotoFile({ change, run });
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
        {value ? <Picture src={value} alt={label} /> : "＋ Photo"}
      </button>
      {value && (
        <button type="button" aria-label={"Remove " + label} onClick={remove}>
          ×
        </button>
      )}
      {value && stopped && (
        <small role="status">Stands still. GIFs over 1 MB do not move.</small>
      )}
    </div>
  );
}
