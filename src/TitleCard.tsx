import { Picture } from "./Picture.tsx";
import type { Question } from "./types.ts";

// Between the questions. The shared screen has the words and the photo, and the
// phones send their players there.
export function TitleCard({ q, host }: { q: Question; host: boolean }) {
  return (
    <section className="title-card" role="status">
      {host && q.image && <Picture src={q.image} alt="" />}
      <h1 data-long={q.prompt.length > 80 || undefined}>{q.prompt}</h1>
      {host ? q.text && <p>{q.text}</p> : <p>Look up at the shared screen.</p>}
    </section>
  );
}
