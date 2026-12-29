import assert from "node:assert/strict";
import test from "node:test";
import { acquireLocalCredentials } from "../src/localCredentials.ts";

function fixture(hash: string, pin: string | null, bootstrapToken = "") {
  const events: string[] = [];
  let token = "";
  let stored = "old";
  const options = {
    hash,
    pin,
    clearHash: () => {
      events.push("clear");
    },
    redeem: async (key: string) => {
      events.push(`redeem:${key}`);
      return "paired";
    },
    bootstrap: async () => {
      events.push(`bootstrap:${token}`);
      return bootstrapToken;
    },
    readStored: () => {
      events.push("read");
      return stored;
    },
    saveStored: (value: string) => {
      events.push("save");
      stored = value;
    },
    setToken: (value: string) => {
      events.push(`token:${value}`);
      token = value;
    },
  };
  return { options, events, current: () => ({ token, stored }) };
}

test("pairing removes the fragment before redemption and bootstraps with the paired token", async () => {
  const f = fixture("#pair=sample", null, "local");
  await acquireLocalCredentials(f.options);
  assert.deepEqual(f.events, [
    "clear",
    "redeem:sample",
    "save",
    "token:paired",
    "bootstrap:paired",
    "token:local",
  ]);
  assert.deepEqual(f.current(), { token: "local", stored: "paired" });
});

test("failed redemption does not save credentials or bootstrap", async () => {
  const f = fixture("#pair=bad", null);
  f.options.redeem = async () => {
    f.events.push("failed");
    throw Error("invalid");
  };
  await assert.rejects(acquireLocalCredentials(f.options));
  assert.deepEqual(f.events, ["clear", "failed"]);
  assert.deepEqual(f.current(), { token: "", stored: "old" });
});

test("bootstrap falls back to stored credentials only on a non-PIN route", async () => {
  const host = fixture("", null);
  await acquireLocalCredentials(host.options);
  assert.deepEqual(host.events, ["bootstrap:", "read", "token:old"]);
  const guest = fixture("", "123456");
  await acquireLocalCredentials(guest.options);
  assert.deepEqual(guest.events, []);
  const pairedGuest = fixture("#pair=sample", "123456");
  await acquireLocalCredentials(pairedGuest.options);
  assert.deepEqual(pairedGuest.events, [
    "clear",
    "redeem:sample",
    "save",
    "token:paired",
  ]);
});
