// The animals that players can be. They are drawn in src/Critter.tsx.
export const animals = [
  "hedgehog",
  "fox",
  "bat",
  "moth",
  "badger",
  "cat",
  "wolf",
  "mouse",
  "frog",
  "hare",
  "raccoon",
  "firefly",
] as const;
export type Animal = (typeof animals)[number];

export const isAnimal = (value: unknown): value is Animal =>
  animals.some((animal) => animal === value);

export const pickAnimal = (chance = Math.random): Animal =>
  animals[Math.floor(chance() * animals.length)];
