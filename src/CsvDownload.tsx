import { Download } from "lucide-react";
import { downloadFile } from "./download.ts";

export function CsvDownload({
  name,
  label,
  csv,
}: {
  name: string;
  label: string;
  csv: () => string;
}) {
  return (
    <button
      className="secondary standings-download"
      onClick={() =>
        downloadFile(
          "quiz-night-" + name + ".csv",
          new Blob([csv()], { type: "text/csv;charset=utf-8" }),
        )
      }
    >
      <Download size={18} aria-hidden="true" />
      {label}
    </button>
  );
}
