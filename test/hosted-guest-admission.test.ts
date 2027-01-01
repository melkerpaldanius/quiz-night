import assert from "node:assert/strict";
import { test } from "node:test";
import { hostedGuestAdmission } from "../src/hostedGuestAdmission.ts";

function fixture() {
  let time = 0;
  const policy = hostedGuestAdmission(() => time, {
    connections: 2,
    perConnection: 2,
    global: 3,
    windowMs: 100,
  });
  return {
    ...policy,
    at: (ms: number) => {
      time = ms;
    },
  };
}

const join = () => ({ joined: true, value: "welcome" });
const miss = () => ({ joined: false, value: "check PIN" });
const cannotRun = () => assert.fail("join evaluated after denial");

test("pre-join slots are bounded and released on join or disconnect", () => {
  const { open } = fixture();
  const first = open()!;
  const second = open()!;
  assert.equal(open(), undefined);
  assert.deepEqual(first.attempt(join), {
    status: "checked",
    value: "welcome",
  });
  const reconnect = open()!;
  assert.equal(open(), undefined);
  first.release();
  assert.equal(open(), undefined);
  second.release();
  second.release();
  assert.ok(open());
  assert.equal(open(), undefined);
  assert.deepEqual(second.attempt(cannotRun), { status: "closed" });
  assert.deepEqual(reconnect.attempt(join), {
    status: "checked",
    value: "welcome",
  });
});

test("failed joins expire at the connection window boundary", () => {
  const { open, at } = fixture();
  const guest = open()!;
  assert.deepEqual(guest.attempt(miss), {
    status: "checked",
    value: "check PIN",
  });
  guest.attempt(miss);
  at(99);
  assert.deepEqual(guest.attempt(cannotRun), { status: "limited" });
  const other = open()!;
  assert.deepEqual(other.attempt(join), {
    status: "checked",
    value: "welcome",
  });
  at(100);
  assert.deepEqual(guest.attempt(join), {
    status: "checked",
    value: "welcome",
  });
});

test("global failures outlive individual connections and expire", () => {
  const { open, at } = fixture();
  const first = open()!;
  first.attempt(miss);
  first.attempt(miss);
  first.release();
  const second = open()!;
  second.attempt(miss);
  second.release();
  const third = open()!;
  at(99);
  assert.deepEqual(third.attempt(cannotRun), { status: "limited" });
  at(100);
  assert.deepEqual(third.attempt(join), {
    status: "checked",
    value: "welcome",
  });
});

test("invalid limits fail at configuration time", () => {
  const limits = { connections: 2, perConnection: 2, global: 3, windowMs: 100 };
  assert.throws(() =>
    hostedGuestAdmission(() => 0, { ...limits, connections: 0 }),
  );
  assert.throws(() =>
    hostedGuestAdmission(() => 0, { ...limits, windowMs: Infinity }),
  );
});

test("successful venue joins release slots without consuming failure budget", () => {
  const policy = hostedGuestAdmission(() => 0);
  for (let i = 0; i < 35; i++)
    assert.deepEqual(policy.open()!.attempt(join), {
      status: "checked",
      value: "welcome",
    });
});
