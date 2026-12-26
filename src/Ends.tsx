import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { letterOf, optionName } from "./answers.ts";
import {
  describePlacement,
  describeStep,
  lastStep,
  leftToPlace,
  middle,
  ownSteps,
  pile,
  placements,
  stepAt,
  type Placement,
} from "./ends.ts";
import { Picture } from "./Picture.tsx";
import type { Answer, Question, Result } from "./types.ts";
import "./ends.css";

const across = (step: number) => ({ left: (100 * step) / lastStep + "%" });

function EndNames({ q: { ends = ["", ""] } }: { q: Question }) {
  return (
    <div className="end-names">
      {ends.map((name, i) => (
        <b key={i}>{name}</b>
      ))}
    </div>
  );
}

function Thing({ q, index }: { q: Question; index: number }) {
  const { image, text } = q.options[index];
  return (
    <span className="end-thing">
      {image && (
        <Picture src={image} alt={text ? "" : "Picture " + letterOf(index)} />
      )}
      {text}
    </span>
  );
}

// Everyone is a dot, the average a diamond and the player's own mark says so.
function Line({
  placed,
  most,
  mine,
  q,
}: {
  placed: Placement;
  most: number;
  mine?: number;
  q: Question;
}) {
  return (
    <div
      className="end-line"
      role="img"
      aria-label={describePlacement(placed, q.ends, mine)}
    >
      {pile(placed.counts, most).map(({ step, aside, height }, i) => (
        <i
          key={i}
          className="end-mark"
          style={
            {
              ...across(step),
              "--aside": aside,
              "--height": height,
            } as CSSProperties
          }
        />
      ))}
      <i className="end-average" style={across(placed.average)} />
      {mine !== undefined && (
        <i className="end-mine" style={across(mine)}>
          You
        </i>
      )}
    </div>
  );
}

const Legend = () => (
  <p className="end-legend">
    <span>
      <i className="end-average" /> Average
    </span>
    <span>
      <i className="end-mark" /> One answer
    </span>
  </p>
);

// Where the room put each thing. Without results, the lines are still empty.
export function EndsBoard({
  q,
  results,
  mine,
}: {
  q: Question;
  results?: Result[];
  mine?: Result;
}) {
  const placed = placements(q.options.length, results ?? []);
  if (results && !placed.length) return <p>No votes this time</p>;
  const most = Math.max(0, ...placed.flatMap(({ counts }) => counts));
  const own = ownSteps(mine?.answer);
  const wordy = q.options.some(({ text }) => text.length > 50);
  return (
    <div
      className="ends"
      data-wordy={wordy || undefined}
      data-many={q.options.length > 4 || undefined}
      data-few={q.options.length < 3 || undefined}
    >
      <div className="end-head">
        {results && <Legend />}
        <EndNames q={q} />
      </div>
      <ul>
        {q.options.map((_, i) => (
          <li key={i}>
            <Thing q={q} index={i} />
            {placed[i] ? (
              <>
                <b aria-hidden>{placed[i].average.toFixed(1)}</b>
                <Line q={q} placed={placed[i]} most={most} mine={own[i]} />
              </>
            ) : (
              <div className="end-line" />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// As wide as the grip in ends.css.
const grip = 34;

function Slider({
  q,
  index,
  step,
  place,
}: {
  q: Question;
  index: number;
  step?: number;
  place: (step?: number) => void;
}) {
  // What the finger does until it lets go, and the step from before.
  const held = useRef<{ moved: boolean; before?: number }>({ moved: false });
  // A touch of the grip moves nothing, and some phones ignore one beside it. Both
  // mean the step under the finger.
  function letGo({ clientX, currentTarget }: PointerEvent) {
    if (held.current.moved || currentTarget.matches(":disabled")) return;
    const { left, width } = currentTarget.getBoundingClientRect();
    place(stepAt(clientX - left, width, grip));
  }
  return (
    <li data-placed={step !== undefined || undefined}>
      <Thing q={q} index={index} />
      <small aria-hidden>
        {step === undefined ? "Not placed yet" : `${step} of ${lastStep}`}
      </small>
      <input
        type="range"
        aria-label={optionName(q, index)}
        max={lastStep}
        value={step ?? middle}
        aria-valuetext={
          step === undefined ? "Not placed yet" : describeStep(step, q.ends)
        }
        onPointerDown={() => (held.current = { moved: false, before: step })}
        onChange={(e) => {
          held.current.moved = true;
          place(Number(e.target.value));
        }}
        onPointerUp={letGo}
        // A screen reader may send nothing but a click, which has no place.
        onClick={() => step === undefined && place(middle)}
        // The finger only scrolls the page, but may have moved the grip already.
        onPointerCancel={() => place(held.current.before)}
      />
    </li>
  );
}

function Sliders({
  q,
  onVote,
}: {
  q: Question;
  onVote: (answer: Answer) => void;
}) {
  const [steps, setSteps] = useState<(number | undefined)[]>(() =>
    q.options.map(() => undefined),
  );
  const placed = steps.filter((step) => step !== undefined);
  return (
    <>
      <div className="ends ends-vote">
        <EndNames q={q} />
        <ul>
          {steps.map((step, i) => (
            <Slider
              key={i}
              q={q}
              index={i}
              step={step}
              place={(next) => setSteps((all) => all.with(i, next))}
            />
          ))}
        </ul>
      </div>
      <p className="end-left" aria-live="polite">
        {leftToPlace(steps)}
      </p>
      <button
        className="vote-submit"
        disabled={placed.length < steps.length}
        onClick={() => onVote(placed)}
      >
        Submit
      </button>
    </>
  );
}

// The shared screen shows the same lines, with nothing on them yet.
export const EndsTask = ({
  q,
  onVote,
}: {
  q: Question;
  onVote?: (answer: Answer) => void;
}) => (onVote ? <Sliders q={q} onVote={onVote} /> : <EndsBoard q={q} />);
