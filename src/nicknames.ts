// Names for a night with owls, fine to show to children and to call out loud.
const moods =
  "Sleepy Moonlit Starry Midnight Dreamy Cozy Twilight Quiet Curious Clever Merry Nimble Velvet Silver Golden Lucky Brave Gentle Snug Sparkling Wandering Humming Dancing Giggling";
const animals =
  "Owl Badger Fox Hedgehog Bat Moth Otter Lynx Raccoon Firefly Dormouse Cricket Hare Toad Wolf Cat Mouse Frog Beaver Nightingale Possum Glowworm Deer Squirrel";

export const nicknames = moods
  .split(" ")
  .flatMap((mood) => animals.split(" ").map((animal) => mood + " " + animal));

export function suggestNickname(current: string, chance = Math.random) {
  const others = nicknames.filter((name) => name !== current);
  return others[Math.floor(chance() * others.length)];
}
