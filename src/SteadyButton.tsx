import { useEffect, useState, type ComponentProps } from "react";

// A press that comes this soon after the screen changed was the second half of a
// double-click, or meant for what stood here a moment ago.
const settleMs = 500;

function useSettled(screen?: string) {
  const [settled, settle] = useState<string>();
  useEffect(() => {
    if (screen === undefined) return;
    const id = setTimeout(() => settle(screen), settleMs);
    return () => clearTimeout(id);
  }, [screen]);
  return settled === screen;
}

type Props = Omit<ComponentProps<"button">, "disabled"> & {
  waiting: boolean;
  // What the button belongs to. It rests for a moment when that changes, so
  // leave it out where no other button can have been before.
  screen?: string;
};

// A button that keeps the keyboard's place while it cannot be used. The browser
// takes the focus from one that is disabled.
export function SteadyButton({ waiting, screen, onClick, ...rest }: Props) {
  const settled = useSettled(screen);
  const rests = waiting || !settled;
  return (
    <button
      {...rest}
      aria-disabled={rests || undefined}
      data-waiting={waiting || undefined}
      onClick={(event) => {
        if (!rests) onClick?.(event);
      }}
    />
  );
}
