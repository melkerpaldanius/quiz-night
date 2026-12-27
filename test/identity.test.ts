import assert from "node:assert/strict";
import test from "node:test";
import {
  composeIdentity,
  isLocalHost,
  type AccountId,
  type HostedAccess,
  type HostedSession,
  type ParticipantId,
  type RoomId,
} from "../src/identity.ts";

const origin = "https://quiz.example";
const alice = "alice" as AccountId;
const bob = "bob" as AccountId;
const ari = "ari" as ParticipantId;
const bo = "bo" as ParticipantId;
const room = { id: "room-A" as RoomId, owner: alice };
const elsewhere = { id: "room-B" as RoomId, owner: bob };
const sessions = {
  host: { role: "host", account: alice },
  player: { role: "player", room: room.id, participant: ari },
  display: { role: "display", room: room.id },
} as const;

function fixture() {
  let now = 100;
  let consulted = 0;
  const records = new Map<string, HostedSession>(
    Object.entries(sessions).map(([key, principal]) => [
      key,
      { principal, expiresAt: 200, revoked: false },
    ]),
  );
  const identity = composeIdentity({
    profile: "hosted",
    origins: [origin],
    now: () => now,
    async resolve(credential) {
      consulted++;
      if (credential === "outage") throw new Error("Unavailable");
      return records.get(credential);
    },
  });
  return {
    read: (credential: unknown, access: HostedAccess, from = origin) =>
      identity.authorize({ credential, origin: from }, access),
    identity,
    records,
    time: (value: number) => {
      now = value;
    },
    consulted: () => consulted,
  };
}

test("local composition preserves same-origin and paired accountless authority", () => {
  const tokens = new Set(["laptop"]);
  const identity = composeIdentity({ profile: "local", hosts: tokens });
  assert.equal(identity.profile, "local");
  assert.equal(identity.identify("laptop").role, "host");
  assert.equal(identity.identify("unpaired").role, "guest");
  assert.equal(isLocalHost(identity.identify("laptop")), true);
  assert.equal(isLocalHost(identity.identify("unpaired")), false);
  assert.equal(isLocalHost(undefined), false);
  assert.equal(identity.identify(["laptop"]).role, "guest");
  tokens.add("paired");
  assert.equal(identity.identify("paired").role, "host");
  assert.equal(identity.allowsOrigin(undefined, "192.0.2.10:3000"), true);
  assert.equal(
    identity.allowsOrigin("http://192.0.2.10:3000", "192.0.2.10:3000"),
    true,
  );
  assert.equal(identity.allowsOrigin(origin, "192.0.2.10:3000"), false);
});

test("hosted composition rejects ambiguous profile and origin configuration", () => {
  assert.throws(
    () =>
      Reflect.apply(composeIdentity, undefined, [
        { profile: "unknown", hosts: new Set(["host"]) },
      ]),
    /Unknown identity profile/,
  );
  for (const origins of [
    [],
    ["http://127.0.0.1"],
    [origin, "http://127.0.0.1"],
    [origin + "/quiz"],
    ["not an origin"],
  ]) {
    assert.throws(
      () =>
        composeIdentity({
          profile: "hosted",
          origins,
          now: Date.now,
          resolve: async () => undefined,
        }),
      /Hosted identity requires explicit HTTPS origins/,
    );
  }
});

test("hosted origins come from explicit HTTPS configuration, without a LAN fallback", async () => {
  const { identity, consulted, read } = fixture();
  assert.equal(identity.profile, "hosted");
  for (const from of [
    "",
    "null",
    "http://127.0.0.1",
    "https://quiz.example.evil.example",
    origin + "/",
  ]) {
    assert.equal(
      await read("host", { capability: "library", owner: alice }, from),
      undefined,
    );
  }
  assert.equal(
    await identity.authorize(
      { credential: "host" },
      { capability: "library", owner: alice },
    ),
    undefined,
  );
  assert.equal(
    await read(["host"], { capability: "library", owner: alice }),
    undefined,
  );
  assert.equal(consulted(), 0);
  for (const token of ["local-pairing-token", "laptop", "123456", "outage"]) {
    assert.equal(
      await read(token, { capability: "library", owner: alice }),
      undefined,
    );
  }
  assert.deepEqual(
    await read("host", { capability: "library", owner: alice }),
    sessions.host,
  );
});

test("hosted hosts only control owned rooms and access owned records", async () => {
  const { read } = fixture();
  assert.deepEqual(
    await read("host", { capability: "control", room }),
    sessions.host,
  );
  assert.equal(
    await read("host", { capability: "control", room: elsewhere }),
    undefined,
  );
  assert.equal(
    await read("host", { capability: "library", owner: bob }),
    undefined,
  );
  assert.equal(
    await read("host", { capability: "library", owner: undefined }),
    undefined,
  );
  assert.equal(
    await read("player", { capability: "library", owner: alice }),
    undefined,
  );
  assert.equal(
    await read("display", { capability: "control", room }),
    undefined,
  );
});

test("player and display grants are distinct and confined to their room", async () => {
  const { read } = fixture();
  assert.deepEqual(
    await read("display", { capability: "display", room }),
    sessions.display,
  );
  assert.equal(
    await read("display", { capability: "display", room: elsewhere }),
    undefined,
  );
  assert.equal(
    await read("player", { capability: "display", room }),
    undefined,
  );
  assert.equal(
    await read("display", { capability: "play", room, participant: ari }),
    undefined,
  );
  assert.deepEqual(
    await read("player", { capability: "play", room, participant: ari }),
    sessions.player,
  );
  assert.equal(
    await read("player", { capability: "play", room, participant: bo }),
    undefined,
  );
  assert.equal(
    await read("player", {
      capability: "rejoin",
      room: elsewhere,
      participant: ari,
    }),
    undefined,
  );
  assert.equal(
    await read("player", {
      capability: "play",
      room: elsewhere,
      participant: ari,
    }),
    undefined,
  );
});

test("reconnect rechecks identity, expiry and revocation against the authority", async () => {
  const { read, records, time } = fixture();
  const reconnect = { capability: "rejoin", room, participant: ari } as const;
  assert.deepEqual(await read("player", reconnect), sessions.player);
  time(199);
  assert.deepEqual(await read("player", reconnect), sessions.player);
  time(200);
  assert.equal(await read("player", reconnect), undefined);
  records.set("renewed", {
    principal: sessions.player,
    expiresAt: 300,
    revoked: false,
  });
  assert.deepEqual(await read("renewed", reconnect), sessions.player);
  records.set("renewed", {
    principal: sessions.player,
    expiresAt: 300,
    revoked: true,
  });
  assert.equal(await read("renewed", reconnect), undefined);
  records.delete("renewed");
  assert.equal(await read("renewed", reconnect), undefined);
  records.set("renewed", {
    principal: sessions.player,
    expiresAt: Infinity,
    revoked: false,
  });
  assert.equal(await read("renewed", reconnect), undefined);
  records.set("renewed", {
    principal: sessions.player,
    expiresAt: 300,
    revoked: false,
  });
  time(NaN);
  assert.equal(await read("renewed", reconnect), undefined);
});
