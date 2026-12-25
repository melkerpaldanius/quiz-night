import { PNG } from "pngjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Four self-contained images so a phone check works without an external photo service.
function shape(i) {
  const png = new PNG({ width: 240, height: 180 });
  const colours = [
    [89, 55, 220],
    [210, 54, 34],
    [0, 121, 96],
    [32, 78, 177],
  ];
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) {
      const u = x - 120,
        v = y - 90;
      const inside = [
        Math.abs(u) + Math.abs(v) < 75,
        u * u + v * v < 63 * 63,
        Math.abs(u) < 58 && Math.abs(v) < 58,
        v < 57 && Math.abs(u) < (v + 70) * 0.58,
      ][i];
      png.data.set(
        [...(inside ? colours[i] : [255, 255, 255]), 255],
        4 * (y * png.width + x),
      );
    }
  return "data:image/png;base64," + PNG.sync.write(png).toString("base64");
}

export const names = ["Ari", "Bo", "Cleo", "Dani", "Eli", "Flo", "Gus", "Hana"];
// Each row supplies an independent expected tally for the eight-person test.
export const rounds = [
  ["single", "What is 2 + 2?", ["3", "4", "5", "6"], [1], "B B B B B A C -", 5],
  [
    "boolean",
    "The Moon orbits Earth.",
    ["True", "False"],
    [0],
    "A A A A A A A A",
    8,
  ],
  [
    "multi",
    "Pick both even numbers",
    ["2", "3", "4"],
    [0, 2],
    "AC CA AC A C B ABC -",
    3,
  ],
  [
    "text",
    "Capital of France?",
    [],
    "Paris",
    "London London London London London London London London",
    0,
  ],
  ["number", "Days in a week?", [], "7", "7 07 7.0 7 6 8 - -", 4],
  [
    "order",
    "Smallest to largest",
    ["10", "1", "5"],
    [1, 2, 0],
    "BCA BCA CBA ABC BAC CAB ACB ABC",
    2,
  ],
  [
    "poll",
    "Pick a fruit",
    ["Pear", "Apple", "Plum"],
    [],
    "A A B B B C C -",
    null,
  ],
  [
    "anonymous",
    "Anonymous vote: tea or coffee?",
    ["Tea", "Coffee"],
    [],
    "A A A B B B B B",
    null,
  ],
  ["rating", "Rate this round", [], [], "1 2 3 4 5 5 5 4", null],
  [
    "cloud",
    "One word for tonight",
    [],
    [],
    "fun Fun FUN good good busy wow nice",
    null,
  ],
  [
    "picture",
    "Which picture matches the one above?",
    ["Diamond", "Circle", "Square", "Triangle"],
    [1],
    "B B B B B B A A",
    6,
  ],
  [
    "single",
    "Let the timer run out",
    ["One", "Two"],
    [0],
    "- - - - - - - -",
    0,
  ],
  [
    "single",
    "Which is the largest?",
    ["1", "2", "3"],
    [2],
    "C C C C C C C C",
    8,
  ],
  [
    "text",
    "Type the word blue",
    [],
    "blue",
    "Blue BLUE blue blue red red red -",
    4,
  ],
  [
    "single",
    "Which city is in Finland?",
    ["Oslo", "Helsinki"],
    [1],
    "B B B B B B B B",
    8,
  ],
].map(([type, prompt, labels, correct, steps, right], i) => ({
  question: {
    type,
    prompt,
    correct,
    seconds: i === 11 ? 5 : 45,
    ...(type === "picture" ? { image: shape(1) } : {}),
    options: labels.map((text, j) =>
      type === "picture" ? { text, image: shape(j) } : { text },
    ),
  },
  steps: steps.split(" "),
  right,
}));

// The first 'right' columns are fully correct. Each set of eight repeats those steps.
export function rehearsal(count) {
  const players = Array.from(
    { length: count },
    (_, i) =>
      names[i % 8] +
      (i < 8 ? "" : "-" + String.fromCharCode(65 + Math.floor(i / 8))),
  );
  return {
    players,
    questions: rounds.map((r) => ({
      ...r,
      steps: players.map((_, i) => r.steps[i % 8]),
      right:
        r.right === null
          ? null
          : Math.floor(count / 8) * r.right + Math.min(count % 8, r.right),
    })),
  };
}
export function writeRehearsal(out) {
  const folder = join(out, "Phone test");
  mkdirSync(folder, { recursive: true });
  const quiz = {
    id: "",
    title: "Phone check",
    theme: "#00655f",
    music: true,
    questions: rounds.map((r) => r.question),
  };
  writeFileSync(
    join(folder, "Phone check.json"),
    JSON.stringify(quiz, null, 2) + "\n",
  );
  const rows = rounds
    .map(({ question: q, steps, right }, i) => {
      const cells = steps.map((a) => "<td>" + a + "</td>").join("");
      return (
        '<tr data-right="' +
        (right ?? "poll") +
        '"><td>' +
        (i + 1) +
        '</td><th scope="row">' +
        q.prompt +
        "</th>" +
        cells +
        '<td class="expected"></td></tr>'
      );
    })
    .join("\n");
  const page = readFileSync(
    new URL("phone-check.html", import.meta.url),
    "utf8",
  )
    .replace(
      "<!-- players -->",
      names.map((n) => "<th>" + n + "</th>").join(""),
    )
    .replace("<!-- rounds -->", rows);
  writeFileSync(join(folder, "Run the check.html"), page);
}
