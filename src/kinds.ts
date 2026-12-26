import type { Kind } from "./types.ts";

type Traits = {
  // What a host marks as right: choices, an order, a text or a spot. An opinion
  // has no key, so its answers are never right or wrong.
  key: "choices" | "order" | "text" | "spot" | null;
  // Comes with answers to choose, order or rate.
  options: boolean;
  // Players write their answer.
  written: boolean;
};

const choices: Traits = { key: "choices", options: true, written: false };
const opinion: Traits = { key: null, options: true, written: false };

// Every type decides here. A new one does not compile without an entry, because
// a question without a decision would give points for any answer.
export const traits: Record<Kind, Traits> = {
  single: choices,
  multi: choices,
  boolean: choices,
  picture: choices,
  order: { key: "order", options: true, written: false },
  text: { key: "text", options: false, written: true },
  number: { key: "text", options: false, written: true },
  spot: { key: "spot", options: false, written: false },
  poll: opinion,
  anonymous: opinion,
  // The room decides who wins, once voting has closed.
  popular: opinion,
  favorites: opinion,
  ends: opinion,
  ratings: opinion,
  rating: { key: null, options: false, written: false },
  cloud: { key: null, options: false, written: true },
  open: { key: null, options: false, written: true },
  // Asks nothing. See src/cards.ts.
  title: { key: null, options: false, written: false },
};

// A page that was open before an update can meet a type that it does not know.
// It treats that as an opinion, so that nothing counts as right by mistake.
export const traitsOf = (type: Kind) => traits[type] ?? opinion;
