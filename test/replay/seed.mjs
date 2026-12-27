// Only loaded in disposable replay child processes. Production IDs and
// credentials still use their regular generators.
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";

let state = 154;
Math.random = () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state / 2 ** 32;
};
if (process.argv[1]?.endsWith("/test/ephyra/worker.ts")) {
  crypto.randomInt = (min, max) => {
    if (max === undefined) [min, max] = [0, min];
    return min + Math.floor(Math.random() * (max - min));
  };
  syncBuiltinESMExports();
}
Date.now = () => 1_700_000_000_000;
globalThis.Date = new Proxy(Date, {
  construct(target, args, newTarget) {
    return Reflect.construct(
      target,
      args.length ? args : [Date.now()],
      newTarget,
    );
  },
});
