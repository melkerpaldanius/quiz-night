import { useEffect, useState } from "react";
import { Picture } from "./Picture.tsx";
import "./cover.css";
import type { QuizSummary } from "./types.ts";

// A quiz's own picture behind its title, dark enough to read any title on. It
// is decoration, so a screen reader passes it by.
export const Cover = ({ src }: { src: string }) => (
  <div className="cover-photo">
    <Picture src={src} alt="" />
  </div>
);

// The library lists quizzes without photos. Get the cover of the one it shows.
// The night sky stays while it loads, and if it cannot be read.
export function LibraryCover({
  quiz: { id, stamp },
  load,
}: {
  quiz: QuizSummary;
  load: (id: string) => Promise<string | undefined>;
}) {
  const [found, show] = useState<{ of: string; src?: string }>();
  useEffect(() => {
    let current = true;
    load(id).then(
      (src) => current && show({ of: id + stamp, src }),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [id, stamp]);
  if (!found?.src || found.of !== id + stamp) return null;
  return <Cover src={found.src} />;
}
