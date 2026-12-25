import { useRef } from "react";

async function resize(file: File) {
  if (
    !/^image\/(png|jpeg|webp|gif)$/i.test(file.type) ||
    file.size > 15 * 1024 * 1024
  )
    throw Error("Use a PNG, JPG, GIF or WebP up to 15 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(scale * bitmap.width));
    canvas.height = Math.max(1, Math.round(scale * bitmap.height));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    bitmap.close();
  }
}

type PhotoProps = {
  value?: string;
  label: string;
  invalid?: boolean;
  run: (task: string, action: () => Promise<void>) => Promise<void>;
  change: (value?: string) => void;
};

export function Photo({ value, label, invalid, change, run }: PhotoProps) {
  const input = useRef<HTMLInputElement>(null);
  function accept(file?: File) {
    if (!file || input.current?.matches(":disabled")) return;
    run("Preparing photo…", async () => change(await resize(file)));
  }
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
        {value ? <img src={value} alt={label} /> : "＋ Photo"}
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
    </div>
  );
}
