import { randomInt } from "node:crypto";
import type { PinLeases } from "./game.ts";

// Single-process directory; it provides no cross-process coordination.
export function hostedRoomDirectory<T>(random: (max: number) => number = randomInt) {
  const owners = new Map<string, { room: T; active: boolean }>();
  const pins = new Map<string, { entry: { room: T; active: boolean } }>();
  function register(owner: string, room: T) {
    if (!owner || owners.has(owner))
      throw Error("Room owner already registered");
    const entry = { room, active: true };
    owners.set(owner, entry);
    const leases: PinLeases = {
      reserve(requested) {
        if (!entry.active) return;
        for (let i = 0; i < (requested === undefined ? 100 : 1); i++) {
          const pin = requested ?? String(random(1_000_000)).padStart(6, "0");
          if (!/^\d{6}$/.test(pin) || pins.has(pin)) continue;
          const lease = { entry };
          pins.set(pin, lease);
          return {
            pin,
            release() {
              if (pins.get(pin) === lease) pins.delete(pin);
            },
          };
        }
      },
    };
    return {
      leases,
      close() {
        if (!entry.active) return;
        entry.active = false;
        if (owners.get(owner) === entry) owners.delete(owner);
        for (const [pin, lease] of pins)
          if (lease.entry === entry) pins.delete(pin);
      },
    };
  }
  return {
    register,
    owner: (owner: string) => owners.get(owner)?.room,
    pin: (pin: string) => pins.get(pin)?.entry.room,
  };
}
