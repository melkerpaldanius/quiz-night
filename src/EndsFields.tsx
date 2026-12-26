import { maxEnd } from "./ends.ts";
import type { Question } from "./types.ts";

type Props = {
  state: {
    q: Question;
    update: (patch: Partial<Question>) => void;
    feedback: (field: string) => object;
  };
};

// What the host writes at the left and at the right of the line.
export function EndsFields({ state }: Props) {
  const { q, update, feedback } = state;
  const [left, right] = q.ends ?? ["", ""];
  return (
    <div className="qe-line">
      <input
        type="text"
        aria-label="Left end"
        {...feedback("end-0")}
        placeholder="Left end, such as Beach"
        maxLength={maxEnd}
        value={left}
        onChange={(e) => update({ ends: [e.target.value, right] })}
      />
      <input
        type="text"
        aria-label="Right end"
        {...feedback("end-1")}
        placeholder="Right end, such as Mountains"
        maxLength={maxEnd}
        value={right}
        onChange={(e) => update({ ends: [left, e.target.value] })}
      />
    </div>
  );
}
