import React, { useEffect, useRef, useState } from "react";
import type { LiveConnection } from "./liveConnection.ts";
import type { State } from "./types.ts";
import { Owl } from "./Owl.tsx";

const names = ["Love", "Star", "Hoot"];
function Drawing({ kind }: { kind: number }) {
  return (
    <svg
      aria-hidden="true"
      width="32"
      height="32"
      viewBox="0 0 32 32"
      stroke="#092a30"
      strokeWidth="2"
      strokeLinejoin="round"
    >
      {kind === 0 ? (
        <path fill="#ffad94" d="M16 28C-12 11 9 -3 16 9C23 -3 44 11 16 28Z" />
      ) : kind === 1 ? (
        <path
          fill="#ffce78"
          d="M16 2L20 11L30 12L23 19L25 29L16 24L7 29L9 19L2 12L12 11Z"
        />
      ) : (
        <>
          <path
            fill="#96e3cf"
            d="M3 4L11 8Q16 6 21 8L29 4V17A13 12 0 0 1 3 17Z"
          />
          <path fill="none" d="M6 16Q10 10 14 16M18 16Q22 10 26 16" />
          <circle fill="#ffce78" cx="16" cy="21" r="3" />
        </>
      )}
    </svg>
  );
}

export function CheerButtons({
  socket,
  state,
}: {
  socket: LiveConnection;
  state: State;
}) {
  const after = useRef(0);
  function send(kind: number) {
    const now = performance.now();
    if (!socket.connected || now < after.current) return;
    after.current = now + 500;
    const { pin, phase, index } = state;
    socket.emit("cheer", { pin, phase, index, kind });
  }
  return (
    <div className="row cheer-buttons" role="group" aria-label="Cheer">
      {names.map((name, i) => (
        <button key={name} aria-label={name} onClick={() => send(i)}>
          <Drawing kind={i} />
        </button>
      ))}
    </div>
  );
}

export function CheerDisplay({ socket }: { socket: LiveConnection }) {
  const [bursts, show] = useState<{ total: number; counts: number[] }[]>([]);
  useEffect(() => {
    let total = 0;
    function receive(counts: number[]) {
      total += counts.reduce((sum, n) => sum + n, 0);
      const burst = { total, counts };
      show((old) => [...old.slice(-5), burst]);
    }
    socket.on("cheers", receive);
    return () => {
      socket.off("cheers", receive);
    };
  }, [socket]);
  const total = bursts.at(-1)?.total ?? 0;
  if (!total) return null;
  return (
    <div className="cheer-display">
      <strong>
        {total} {total === 1 ? "cheer" : "cheers"}
      </strong>
      {bursts.map(({ total, counts }) => (
        <div key={total} className="cheer-flight" aria-hidden="true">
          {counts.map(
            (n, i) =>
              n > 0 && (
                <span key={i}>
                  <Drawing kind={i} />
                  {n > 1 && "×" + n}
                </span>
              ),
          )}
          {counts.reduce((sum, n) => sum + n, 0) >= 5 && <Owl mood="happy" />}
        </div>
      ))}
    </div>
  );
}
