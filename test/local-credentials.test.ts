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

test("credential renewal uses its supplied source and reconnects only for a new token", async () => {
  const { renewCredentials } = await import("../src/credentialRenewal.ts");
  const applied: string[] = [];
  assert.equal(
    await renewCredentials(
      () => "old",
      async () => "new",
      (token) => applied.push(token),
    ),
    true,
  );
  assert.deepEqual(applied, ["new"]);
  assert.equal(
    await renewCredentials(
      () => "new",
      async () => "new",
      (token) => applied.push(token),
    ),
    false,
  );
  assert.equal(
    await renewCredentials(
      () => "new",
      async () => undefined,
      (token) => applied.push(token),
    ),
    false,
  );
  assert.deepEqual(applied, ["new"]);
  await assert.rejects(
    renewCredentials(
      () => "new",
      async () => {
        throw Error("offline");
      },
      (token) => applied.push(token),
    ),
  );
  assert.deepEqual(applied, ["new"]);
});

test("renewal compares the live credential after the refresh resolves", async () => {
  const { renewCredentials } = await import("../src/credentialRenewal.ts");
  let current = "old";
  let finish!: (value: string) => void;
  const pending = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const applied: string[] = [];
  const result = renewCredentials(
    () => current,
    () => pending,
    (value) => applied.push(value),
  );
  current = "new";
  finish("new");
  assert.equal(await result, false);
  assert.deepEqual(applied, []);
});
