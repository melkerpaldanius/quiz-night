import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Original woodland portraits, including the Quiz Night mark from src/Owl.tsx.
// Embed the images so the exported demo works without a network connection.
const animals = ["Fox", "Owl", "Bear", "Rabbit"];
const portraits = animals.map((name) => {
  const file = new URL(`./woodland/${name.toLowerCase()}.png`, import.meta.url);
  return "data:image/png;base64," + readFileSync(file).toString("base64");
});

export const memeQuote = "Two is even. So am I. Mostly.";
const names = ["Ari", "Bo", "Cleo", "Dani", "Eli", "Flo", "Gus", "Hana"];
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
    "1,5,10 1,5,10 5,1,10 10,1,5 1,10,5 5,10,1 10,5,1 10,1,5",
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
    "Which animal is the Quiz Night mascot?",
    animals,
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
  // The first five columns vote for the winner.
  [
    "popular",
    "Which is the best snack?",
    ["Popcorn", "Crisps", "Sweets"],
    [],
    "A A A A A B B C",
    5,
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
    "spot",
    "Where is the beak of the owl?",
    [],
    [5000, 6500, 700, 10_000, 7500],
    "beak beak beak beak beak ear ear -",
    5,
  ],
  [
    "favorites",
    "Put the snacks in order, best first",
    ["Nuts", "Fruit", "Cake"],
    [],
    "Cake,Nuts,Fruit Cake,Nuts,Fruit Cake,Fruit,Nuts Nuts,Cake,Fruit Cake,Nuts,Fruit Fruit,Cake,Nuts Nuts,Fruit,Cake -",
    null,
  ],
  // Each cell has a number for every thing in the order shown, or x to leave it
  // out. The dessert leads with four votes.
  [
    "ratings",
    "How do you rate the dinner?",
    ["Starter", "Main course", "Dessert"],
    [],
    "3,5,5 3,4,x 4,5,x 2,4,5 3,5,4 4,4,x 3,5,5 -",
    null,
  ],
  // Each cell has a step for every thing. Nobody puts the summer in the middle,
  // but its average is there.
  [
    "ends",
    "Beach or mountains?",
    ["Summer", "Winter"],
    [],
    "2,8 1,9 3,10 8,7 9,0 10,8 2,7 -",
    null,
  ],
  [
    "open",
    "What would you bring to a desert island?",
    [],
    [],
    "rope matches water water hammock books sunscreen -",
    null,
  ],
].map(([type, prompt, labels, correct, steps, right], i) => ({
  question: {
    type,
    prompt,
    correct,
    seconds: i === 11 ? 5 : 45,
    ...(type === "ends" ? { ends: ["Beach", "Mountains"] } : {}),
    ...(type === "picture" || type === "spot" ? { image: portraits[1] } : {}),
    ...(i === 2
      ? { meme: { image: portraits[1], text: memeQuote, motion: "glide" } }
      : {}),
    options: labels.map((text, j) =>
      type === "picture" ? { text, image: portraits[j] } : { text },
    ),
  },
  steps: steps.split(" "),
  right,
}));

// Where to point on the portrait of the owl.
const places = { beak: [5000, 6500], ear: [1600, 1200] };

// The places of the buttons that a cell of the worksheet stands for. Letters
// name a button by its place. Every game mixes the answers of an ordering and
// of favorites, so their cells name the answers instead. Ratings are numbers
// already, and 0 stands for something that was left out. Two ends have steps.
export function picks({ type, options }, step) {
  if (type === "spot") return places[step];
  if (type === "ends") return step.split(",").map(Number);
  if (type === "ratings")
    return step.split(",").map((mark) => (mark === "x" ? 0 : Number(mark)));
  if (type !== "order" && type !== "favorites")
    return Array.from(step, (c) => "ABCD".indexOf(c));
  const shown = options.map(({ text }) => text);
  return step.split(",").map((text) => shown.indexOf(text));
}

// Whether players hear that an answer was right or wrong. The winners of a
// popular vote earn points, but its summary counts votes like a poll.
export const isGraded = (question, right) =>
  right !== null && question.type !== "popular";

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
      // A long order may continue on the next line.
      const cells = steps
        .map((a) => "<td>" + a.replaceAll(",", ",<wbr>") + "</td>")
        .join("");
      return (
        '<tr data-right="' +
        (isGraded(q, right) ? right : "poll") +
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
