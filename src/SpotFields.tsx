import { useRef } from "react";
import { Circle, SpotPad, type Size } from "./Spot.tsx";
import { areaAt, isArea, largest, resize, smallest } from "./spot.ts";
import type { Question } from "./types.ts";

type Props = {
  state: {
    q: Question;
    update: (patch: Partial<Question>) => void;
    feedback: (field: string) => object;
  };
};

// What the host draws on the question photo.
export function SpotFields({ state }: Props) {
  const { q, update, feedback } = state;
  const area = isArea(q.correct) ? q.correct : undefined;
  // The photo that the last circle was drawn on.
  const circled = useRef<string>(undefined);
  if (area) circled.current = q.image;
  const lost = !area && circled.current && circled.current !== q.image;
  function place(spot: number[], { width, height }: Size) {
    const radius = area?.[2] ?? 2 * smallest;
    update({ correct: areaAt(spot, radius, width, height) });
  }
  return (
    <section className="qe-spot" aria-label="Right spot">
      {lost && (
        <p role="status" className="qe-note">
          The circle is gone, because the photo changed.
        </p>
      )}
      {q.image ? (
        <SpotPad
          key={q.image}
          src={q.image}
          value={area?.slice(0, 2)}
          change={place}
          label="Right spot"
          feedback={feedback("correct")}
        >
          <Circle area={area} />
        </SpotPad>
      ) : (
        <p>Add a question photo first. Then mark the right spot on it here.</p>
      )}
      {area && (
        <label>
          Size of the circle
          <input
            type="range"
            min={smallest}
            max={largest}
            step={100}
            value={area[2]}
            aria-valuetext={area[2] / 50 + "% of the photo"}
            onChange={(e) =>
              update({ correct: resize(area, Number(e.target.value)) })
            }
          />
        </label>
      )}
    </section>
  );
}
