import React from "react";

type Mood = "wait" | "happy" | "oops" | "neutral";

function Eye({ mood, right }: { mood: Mood; right: boolean }) {
  return mood === "happy" ? (
    <path
      d="M85 106Q98 84 111 106"
      fill="none"
      stroke="var(--ink)"
      strokeWidth="7"
      strokeLinecap="round"
    />
  ) : (
    <g className={right ? "owl-eye mirror" : "owl-eye"}>
      <circle
        cx="101"
        cy="103"
        r={mood === "wait" ? 19 : 16}
        fill="var(--ink)"
      />
      <circle cx="96" cy="97" r="5" fill="#fff" />
      <circle cx="108" cy="109" r="2" fill="#fff" />
    </g>
  );
}

// The same face is used at small sizes in the wordmark and on the full illustration.
function Face({ mood }: { mood: Mood }) {
  return (
    <>
      <path
        fill="var(--ink)"
        stroke="var(--yellow)"
        strokeWidth="3"
        d="M51 40Q92 71 130 57Q168 71 209 40L198 85Q215 146 130 164Q45 146 62 85Z"
      />
      {[false, true].map((right) => (
        <g
          key={String(right)}
          transform={right ? "translate(260 0) scale(-1 1)" : undefined}
        >
          <path fill="#19877c" d="M58 50L130 83V147Q43 137 71 82Z" />
          <path fill="#95debd" d="M65 65L130 85V151Q72 142 69 99L86 100Z" />
          <circle
            cx="98"
            cy="103"
            r="32"
            fill="#fff6d7"
            stroke="var(--ink)"
            strokeWidth="4"
          />
          <circle cx="98" cy="103" r="24" fill="var(--yellow)" />
          <Eye mood={mood} right={right} />
          <path
            fill="var(--yellow)"
            d={
              mood === "oops"
                ? "M58 82L126 61L113 75Z"
                : "M50 45L128 74L130 87Z"
            }
          />
          <path fill="#fc9978" d="M78 128l14 4-4 5Z" />
        </g>
      ))}
      <path
        d="M119 119L130 110L141 119L130 139Z"
        fill="#ffad4b"
        stroke="var(--ink)"
        strokeWidth="3"
      />
    </>
  );
}

export function Mark() {
  return (
    <svg
      aria-hidden="true"
      viewBox="42 32 176 140"
      width="1.5em"
      height="1.2em"
    >
      <Face mood="neutral" />
    </svg>
  );
}

function Moon() {
  return (
    <>
      <circle cx="130" cy="110" r="100" fill="#ffda88" />
      <path
        fill="#ffe9ad"
        d="M38 71A100 100 0 0 1 222 71ZM33 82H227L229 94H31ZM30 103H230V109H30Z"
      />
      <circle
        cx="130"
        cy="110"
        r="107"
        stroke="var(--yellow)"
        strokeOpacity=".65"
        fill="none"
      />
      <g className="twinkles" fill="#ffdf95">
        <path d="M26 26l3 11 9 3-9 3-3 11-3-11-9-3 9-3ZM234 124l3 14 12 3-12 3-3 14-3-14-12-3 12-3ZM223 13l2 8 7 2-7 2-2 8-2-8-7-2 7-2Z" />
      </g>
      <path stroke="var(--yellow)" strokeWidth="3" d="M20 218H240M60 225H200" />
    </>
  );
}

export function Owl({ mood = "neutral" }: { mood?: Mood }) {
  return (
    <svg className="show-owl" aria-hidden="true" viewBox="0 0 260 238">
      <Moon />
      <g className="owl-body">
        <path
          fill="var(--ink)"
          d="M83 107Q48 128 47 216Q65 213 80 195Q130 239 180 195Q195 213 213 216Q212 128 177 107Z"
        />
        <path fill="#168a7b" d="M80 114Q80 208 130 213Q180 208 180 114Z" />
        {[0, 1, 2].map((i) => (
          <path
            key={i}
            transform={"translate(0 " + i * 14 + ")"}
            fill="none"
            stroke="#9ce8c9"
            strokeWidth="4"
            d={"M" + (98 + i * 7) + " 149L130 165L" + (162 - i * 7) + " 149"}
          />
        ))}
        {[false, true].map((right) => (
          <g
            key={String(right)}
            transform={right ? "translate(260 0) scale(-1 1)" : undefined}
          >
            <path fill="#11615f" d="M82 127Q49 150 53 205Q81 181 82 127Z" />
            <path
              d="M65 174L73 150M64 189L74 165"
              stroke="#58b7a1"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <path
              d="M93 219v-5q3-5 6 0v5m6 0v-5q3-5 6 0v5"
              fill="none"
              stroke="#ffbd57"
              strokeWidth="4"
              strokeLinecap="round"
            />
          </g>
        ))}
        <g className="owl-face">
          <Face mood={mood} />
        </g>
      </g>
    </svg>
  );
}

export function Nightscape() {
  return (
    <div className="nightscape" aria-hidden="true">
      <svg viewBox="0 0 700 300" preserveAspectRatio="none">
        <path
          fill="#ffffff0c"
          d="M0 300V263H74V244H99V254H135V263H201V237H241V250H283V216H313V243H349V225H391V206H411V248H501V207H584V256H620V174H644V207H659V192H700V300Z"
        />
        <path
          fill="#061f25"
          d="M0 300V281H135V269H228V282H296V240H332V253H368V204H375V194H381V161H384V194H391V204H397V269H457V252H516V269H558V226H590V244H625V232H661V213L675 195L689 213V262H700V300Z"
        />
        <path
          stroke="var(--yellow)"
          opacity=".65"
          strokeWidth="3"
          strokeDasharray="4 7"
          d="M306 250h18m49-35h20m-20 9h20m-20 9h20m174 4h19m-19 9h19m51 4h16m15-26h15m-15 9h15"
        />
      </svg>
      <svg viewBox="0 0 700 300" preserveAspectRatio="xMidYMid slice">
        {[
          [35, 45],
          [183, 29],
          [345, 63],
          [294, 146],
          [428, 24],
          [657, 48],
          [619, 129],
          [399, 122],
          [228, 227],
        ].map(([x, y], i) => (
          <path
            key={x}
            transform={
              "translate(" + x + " " + y + ") scale(" + (i % 2 ? 0.6 : 1) + ")"
            }
            fill="#ffdf95"
            d="M0-8L2-2L7 0L2 2L0 8L-2 2L-7 0L-2-2Z"
          />
        ))}
      </svg>
      <Owl />
    </div>
  );
}
