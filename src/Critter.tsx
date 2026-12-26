import type { ReactNode } from "react";
import type { Animal } from "./animals.ts";

const ink = "var(--ink)";

// Draws one half and its mirror image.
const Twins = ({ children }: { children: ReactNode }) => (
  <>
    {children}
    <g transform="translate(48 0) scale(-1 1)">{children}</g>
  </>
);
const Eyes = ({ x = 17, y = 25, r = 3 }) => (
  <Twins>
    <circle cx={x} cy={y} r={r} fill={ink} />
    <circle cx={x + r * 0.35} cy={y - r * 0.35} r={r * 0.35} fill="#fff" />
  </Twins>
);
const Nose = ({ y = 33, fill = ink }) => (
  <path d={`M20 ${y}h8l-4 4.5z`} fill={fill} />
);

// Faces in front of the moon, with one clear feature each, so that they can be
// told apart when they are as small as a letter.
const faces: Record<Animal, ReactNode> = {
  hedgehog: (
    <>
      <path
        fill="#7a4a2f"
        d="M24 3l4 6 6-4 1 7 7-1-2 7 6 2-4 6 4 5-6 3 1 7H7l1-7-6-3 4-5-4-6 6-2-2-7 7 1 1-7 6 4z"
      />
      <path
        fill="#ffdfb5"
        d="M24 17c10 0 15 7 15 14 0 8-8 13-15 13S9 39 9 31c0-7 5-14 15-14z"
      />
      <Eyes y={28} />
      <circle cx="24" cy="36" r="3.6" fill={ink} />
    </>
  ),
  fox: (
    <>
      <Twins>
        <path fill="#e8702a" d="M5 4l15 10-12 12z" />
        <path fill={ink} d="M8 8l7 5-6 6z" />
      </Twins>
      <path
        fill="#f58a3c"
        d="M24 11c10 0 18 6 18 13L24 45 6 24c0-7 8-13 18-13z"
      />
      <Twins>
        <path fill="#fff" d="M6 25c8-1 14 5 18 19z" />
      </Twins>
      <Eyes y={24} />
      <circle cx="24" cy="41" r="3.6" fill={ink} />
    </>
  ),
  bat: (
    <>
      <Twins>
        <path
          fill="#5b4a9c"
          d="M22 22C14 12 8 12 1 13c4 4 3 9 3 14 4-2 6 0 7 4 3-2 6-1 8 3z"
        />
        <path fill="#7a67c4" d="M12 5l11 9-8 9z" />
      </Twins>
      <ellipse cx="24" cy="26" rx="11" ry="12" fill="#7a67c4" />
      <Eyes x={19.5} y={24} />
      <path fill="#fff" d="M19 32h4l-2 5zM25 32h4l-2 5z" />
    </>
  ),
  moth: (
    <>
      <Twins>
        <path fill="#c98d5b" d="M23 16C17 6 5 5 2 11c-2 7 4 16 21 15z" />
        <path fill="#e3b27c" d="M23 25C12 24 6 30 9 38c3 7 12 4 14-7z" />
        <circle cx="11" cy="15" r="4.2" fill="#fff6d7" />
        <circle cx="11" cy="15" r="2" fill={ink} />
        <path
          d="M23 12c-1-5-4-8-8-9"
          fill="none"
          stroke={ink}
          strokeWidth="2"
          strokeLinecap="round"
        />
      </Twins>
      <ellipse cx="24" cy="25" rx="4" ry="15" fill={ink} />
      <path stroke="#ffce78" strokeWidth="2" d="M20.5 24h7M20.5 29h7M21 34h6" />
    </>
  ),
  badger: (
    <>
      <Twins>
        <circle cx="9" cy="13" r="5.5" fill={ink} />
        <circle cx="9" cy="13" r="2.2" fill="#fff" />
      </Twins>
      <path
        fill="#fff"
        d="M24 5c12 0 18 9 17 18-1 10-9 21-17 21S8 33 7 23C6 14 12 5 24 5z"
      />
      <Twins>
        <path
          fill={ink}
          d="M18 6c-7 2-11 9-11 17 1 7 5 13 9 17 3-10 5-22 2-34z"
        />
        <circle cx="13.5" cy="24" r="2.6" fill="#fff" />
        <circle cx="13.5" cy="24" r="1.4" fill={ink} />
      </Twins>
      <Nose y={36} />
    </>
  ),
  cat: (
    <>
      <Twins>
        <path fill="#26323d" d="M6 3l15 11L6 27z" />
        <path fill="#ffad94" d="M9 9l7 5-7 6z" />
      </Twins>
      <ellipse cx="24" cy="27" rx="19" ry="17" fill="#26323d" />
      <Twins>
        <ellipse cx="16" cy="25" rx="5" ry="4.6" fill="#ffce78" />
        <ellipse cx="16" cy="25" rx="1.5" ry="4.2" fill="#071a1e" />
        <path stroke="#fff" strokeWidth="1.5" d="M18 35L4 33M18 37L5 40" />
      </Twins>
      <Nose y={32} fill="#ffad94" />
    </>
  ),
  wolf: (
    <>
      <Twins>
        <path fill="#6f8590" d="M8 2l12 13L6 25z" />
        <path fill="#ffdfd4" d="M10 8l6 7-6 5z" />
        <path fill="#6f8590" d="M7 20L2 31l8 1-2 6 9-1z" />
      </Twins>
      <path
        fill="#8ea4ae"
        d="M24 10c11 0 17 7 16 16-1 10-9 19-16 19S9 36 8 26c-1-9 5-16 16-16z"
      />
      <path
        fill="#fff"
        d="M24 27c6 0 10 4 9 9-1 5-5 9-9 9s-8-4-9-9c-1-5 3-9 9-9z"
      />
      <Eyes x={15.5} y={23} />
      <Nose y={31} />
    </>
  ),
  mouse: (
    <>
      <Twins>
        <circle cx="10" cy="13" r="10" fill="#a8b3b8" />
        <circle cx="10" cy="13" r="6" fill="#ffb9ab" />
      </Twins>
      <path
        fill="#c4cdd1"
        d="M24 12c10 0 16 7 16 14 0 9-10 18-16 18S8 35 8 26c0-7 6-14 16-14z"
      />
      <Eyes y={26} />
      <circle cx="24" cy="40" r="3.6" fill="#f2796b" />
    </>
  ),
  frog: (
    <>
      <Twins>
        <circle cx="13" cy="13" r="9" fill="#3f9d4f" />
        <circle cx="13" cy="13" r="5.5" fill="#fff6d7" />
        <circle cx="13" cy="13" r="2.8" fill={ink} />
      </Twins>
      <ellipse cx="24" cy="29" rx="21" ry="14" fill="#59bf63" />
      <path
        d="M9 29c7 9 23 9 30 0"
        fill="none"
        stroke={ink}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <Twins>
        <circle cx="21.5" cy="23" r="1.2" fill={ink} />
      </Twins>
    </>
  ),
  hare: (
    <>
      <Twins>
        <path fill="#b98a5e" d="M12 0c6 2 9 12 9 21l-8 1C8 14 7 3 12 0z" />
        <path fill="#ffcdbd" d="M13 5c3 3 4 9 4 14l-3 1c-2-5-3-11-1-15z" />
      </Twins>
      <ellipse cx="24" cy="31" rx="15" ry="14" fill="#d3a677" />
      <Eyes y={29} />
      <Nose y={34} fill="#e2705f" />
      <path fill="#fff" d="M20.5 39.500h7v5h-7z" />
      <path stroke={ink} d="M24 39v6" />
    </>
  ),
  raccoon: (
    <>
      <Twins>
        <circle cx="10" cy="11" r="7" fill="#5f6d74" />
        <circle cx="10" cy="11" r="3.5" fill="#fff" />
      </Twins>
      <path
        fill="#b9c3c7"
        d="M24 7c12 0 20 9 19 18-3 11-12 19-19 19S8 36 5 25C4 16 12 7 24 7z"
      />
      <Twins>
        <path
          fill="#26323d"
          d="M4 24c4-6 14-7 18-1 1 6-6 11-11 11-4-1-6-5-7-10z"
        />
        <circle cx="15" cy="26" r="3.6" fill="#fff" />
        <circle cx="15.5" cy="26" r="2" fill={ink} />
      </Twins>
      <Nose y={34} />
    </>
  ),
  firefly: (
    <>
      <circle cx="24" cy="35" r="15" fill="#fff04d" />
      <path
        d="M4 34h4M7 45l3-3M44 34h-4M41 45l-3-3"
        stroke="#e8a21a"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <Twins>
        <path fill="#5f7f8a" d="M23 17C12 10 2 14 1 22c2 7 12 7 21 2z" />
        <path
          d="M21 9c-1-4-4-6-8-6"
          fill="none"
          stroke={ink}
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </Twins>
      <path fill={ink} d="M24 15c5 0 7 6 7 14H17c0-8 2-14 7-14z" />
      <path fill="#fffbd0" d="M17 29h14c0 8-3 14-7 14s-7-6-7-14z" />
      <path fill="#e2553f" d="M15 17c0-7 4-12 9-12s9 5 9 12z" />
      <Twins>
        <circle cx="20" cy="12" r="2.2" fill="#fff" />
        <circle cx="20.3" cy="12" r="1.2" fill={ink} />
      </Twins>
    </>
  ),
};

// Beside a name, which says who it is. Nothing for those without an animal.
export function Critter({ animal }: { animal?: Animal }) {
  // Another version of the app may have saved one that this version lacks.
  if (!animal || !Object.hasOwn(faces, animal)) return null;
  return (
    <svg className="critter" aria-hidden="true" viewBox="-3 -3 54 54">
      <circle cx="24" cy="24" r="26" fill="#ffe9ad" />
      {faces[animal]}
    </svg>
  );
}
