import {
  useId,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { Picture } from "./Picture.tsx";
import {
  describeArea,
  describeSpot,
  full,
  isArea,
  isSpot,
  nudge,
  shareOf,
  type Spots,
} from "./spot.ts";
import type { Answer, Question, State } from "./types.ts";
import "./spot.css";

const percent = (share: number) => share / (full / 100) + "%";
const placeOf = ([x, y]: number[]) => ({ left: percent(x), top: percent(y) });
const middle = [full / 2, full / 2];

export type Size = { width: number; height: number };

// The box takes the shape of the photo, so that a share of the one is the same
// share of the other. A small photo is enlarged, or nobody could hit it.
function usePhotoShape() {
  const [size, setSize] = useState<Size>();
  function onLoad({ currentTarget }: SyntheticEvent<HTMLImageElement>) {
    const { naturalWidth: width, naturalHeight: height } = currentTarget;
    if (width && height) setSize({ width, height });
  }
  const style = size && { "--ratio": size.width / size.height };
  return { size, onLoad, style: style as CSSProperties | undefined };
}

export function Circle({ area }: { area?: Answer }) {
  if (!isArea(area)) return null;
  const [, , radius, width, height] = area;
  const across = (side: number) => (200 * radius) / side + "%";
  return (
    <span className="spot-clip">
      <i
        className="spot-area"
        style={{
          ...placeOf(area),
          width: across(width),
          height: across(height),
        }}
      />
    </span>
  );
}

// A photo with the right area and the marks of those who answered.
export function SpotPhoto({ src, ...spots }: Spots & { src?: string }) {
  const { style, onLoad } = usePhotoShape();
  const { area, mine, marks = [] } = spots;
  return (
    <div
      className="spot"
      role="img"
      aria-label={("Question photo. " + describeArea(spots)).trim()}
      style={style}
      data-crowd={marks.length > 30 || undefined}
    >
      <Picture src={src} alt="" onLoad={onLoad} />
      <Circle area={area} />
      {marks.map(
        (mark, i) =>
          isSpot(mark) && (
            <i key={i} className="spot-mark" style={placeOf(mark)} />
          ),
      )}
      {isSpot(mine) && (
        <i className="spot-mark" data-mine style={placeOf(mine)} />
      )}
    </div>
  );
}

// The shared screen shows where everyone pointed, and a phone only its own
// mark. Names belong in the report.
export function SpotResult({ s, q }: { s: State; q: Question }) {
  const results = s.results ?? [];
  const mine = s.me && results.find(({ name }) => name === s.me?.name);
  return (
    <SpotPhoto
      src={q.image}
      area={q.correct}
      mine={mine?.answer}
      marks={s.me ? undefined : results.map(({ answer }) => answer)}
    />
  );
}

// A finger hides what it points at. Show it enlarged beside the finger.
const zoom = 2.5;
function Lens({
  src,
  spot: [x, y],
  width,
  below,
}: {
  src?: string;
  spot: number[];
  width: number;
  below: boolean;
}) {
  const left = `clamp(var(--lens) / 2, ${percent(x)}, 100% - var(--lens) / 2)`;
  return (
    <span
      className="spot-lens"
      data-below={below || undefined}
      aria-hidden
      style={{ left, top: percent(y) }}
    >
      <span
        style={{
          width: width * zoom,
          transform: `translate(-${percent(x)}, -${percent(y)})`,
        }}
      >
        <Picture src={src} alt="" />
      </span>
    </span>
  );
}

// Moves the mark as far as the finger moves, wherever the finger took hold.
function useGrip(
  box: RefObject<HTMLDivElement | null>,
  value: number[] | undefined,
  move: (spot: number[]) => void,
) {
  const grip = useRef<{ x: number; y: number }>(undefined);
  const [lens, setLens] = useState<{ width: number; below: boolean }>();
  function onPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (!value || e.button) return;
    const { left, top, width, height } = box.current!.getBoundingClientRect();
    const y = top + (value[1] / full) * height;
    grip.current = {
      x: e.clientX - (value[0] / full) * width - left,
      y: e.clientY - y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setLens({ width, below: y < 190 });
  }
  function onPointerMove(e: PointerEvent) {
    if (!grip.current) return;
    const { left, top, width, height } = box.current!.getBoundingClientRect();
    move([
      shareOf(e.clientX - grip.current.x - left, width),
      shareOf(e.clientY - grip.current.y - top, height),
    ]);
  }
  function letGo() {
    grip.current = undefined;
    setLens(undefined);
  }
  return {
    lens,
    grips: {
      onPointerDown,
      onPointerMove,
      onPointerUp: letGo,
      onPointerCancel: letGo,
      onLostPointerCapture: letGo,
    },
  };
}

// The mark is a slider, so that a keyboard and a screen reader can use it, too.
function Handle({
  spot,
  move,
  label,
  keys,
  ...rest
}: ComponentProps<"button"> & {
  spot?: number[];
  move: (spot: number[]) => void;
  label: string;
  keys: string;
}) {
  function press(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const moved = nudge(spot ?? middle, e.key, e.shiftKey);
    if (!moved) return;
    e.preventDefault();
    move(spot ? moved : middle);
  }
  return (
    <button
      type="button"
      className="spot-handle"
      data-placed={!!spot || undefined}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round((spot ?? middle)[0] / (full / 100))}
      aria-valuetext={spot ? describeSpot(spot) : "Not placed yet"}
      aria-describedby={keys}
      {...rest}
      style={placeOf(spot ?? middle)}
      onKeyDown={press}
      onClick={(e) => {
        // A click also ends each drag.
        e.stopPropagation();
        if (!spot) move(middle);
      }}
    />
  );
}

type PadProps = {
  src?: string;
  value?: number[];
  change: (spot: number[], size: Size) => void;
  label: string;
  // What the editor says about a mark that is missing.
  feedback?: object;
  children?: ReactNode;
};

// A photo to point at. A tap places the mark, and dragging or the arrow keys
// move it. A swipe that starts beside the mark scrolls the page as usual.
export function SpotPad({
  src,
  value,
  change,
  label,
  feedback,
  children,
}: PadProps) {
  const { size, style, onLoad } = usePhotoShape();
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const keys = useId();
  const move = (spot: number[]) => size && change(spot, size);
  const { lens, grips } = useGrip(box, value, move);
  function tap(e: MouseEvent) {
    if (handle.current!.matches(":disabled")) return;
    const { left, top, width, height } = box.current!.getBoundingClientRect();
    move([shareOf(e.clientX - left, width), shareOf(e.clientY - top, height)]);
    // On a computer the arrow keys can take over from here.
    if ((e.nativeEvent as globalThis.PointerEvent).pointerType !== "touch")
      handle.current!.focus({ preventScroll: true });
  }
  return (
    <>
      <div className="spot spot-pad" ref={box} style={style} onClick={tap}>
        <Picture src={src} alt="Question" onLoad={onLoad} />
        {children}
        <Handle
          ref={handle}
          spot={value}
          move={move}
          label={label}
          keys={keys}
          {...feedback}
          {...grips}
        />
        {lens && value && <Lens src={src} spot={value} {...lens} />}
      </div>
      <small className="spot-keys" id={keys}>
        The arrow keys move the mark, with Shift in larger steps.
      </small>
    </>
  );
}

export function SpotVote({
  src,
  onVote,
}: {
  src?: string;
  onVote: (answer: Answer) => void;
}) {
  const [mark, place] = useState<number[]>();
  return (
    <>
      <SpotPad src={src} value={mark} change={place} label="Your mark" />
      <button
        className="vote-submit"
        disabled={!mark}
        onClick={() => mark && onVote(mark)}
      >
        Submit
      </button>
    </>
  );
}
