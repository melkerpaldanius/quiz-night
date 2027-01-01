import assert from "node:assert/strict";
import { test } from "node:test";
import { hostedPostgresWiring } from "../src/hostedPostgresWiring.ts";
import { composeIdentity, type AccountId } from "../src/identity.ts";

const origin = "https://fixture.invalid";
const identity = composeIdentity({
  profile: "hosted",
  origins: [origin],
  now: () => 1,
  resolve: async () => undefined,
});

test("hosted wiring validates configuration before opening dependencies", async () => {
  let opened = 0;
  const options = {
    owner: "a" as AccountId,
    identity,
    now: () => 1,
    cookie: {
      origin: "http://fixture.invalid",
      readSession: async () => undefined,
    },
    openDatabase: async () => {
      opened++;
      throw Error("unexpected");
    },
  };
  await assert.rejects(hostedPostgresWiring(options));
  assert.equal(opened, 0);
});

test("hosted wiring closes dependencies when schema is not ready", async () => {
  let closed = 0;
  const database = {
    async query() {
      return { rows: [] };
    },
    async transaction<T>(
      work: (tx: { query(): Promise<{ rows: never[] }> }) => Promise<T>,
    ) {
      return work(this);
    },
  };
  await assert.rejects(
    hostedPostgresWiring({
      owner: "a" as AccountId,
      identity,
      now: () => 1,
      cookie: { origin, readSession: async () => undefined },
      openDatabase: async () => ({
        database,
        close: async () => {
          closed++;
        },
      }),
    }),
  );
  assert.equal(closed, 1);
});

test("node PostgreSQL composition rejects missing database configuration", async () => {
  const { hostedNodePostgres } = await import("../src/hostedNodePostgres.ts");
  assert.throws(() => hostedNodePostgres({ owner: "a" as AccountId, identity, now: () => 1, cookie: { origin, readSession: async () => undefined }, databaseUrl: "" }));
});
