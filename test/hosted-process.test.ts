import test from "node:test";
import assert from "node:assert/strict";
import { io } from "socket.io-client";
import {
  launchHostedProcess,
  parseHostedPort,
  runHostedProcess,
} from "../src/hostedProcess.ts";
import { composeIdentity, type AccountId } from "../src/identity.ts";
import type { GuestAssignments } from "../src/submissions.ts";

const owner = "synthetic-owner" as AccountId;
const verified = composeIdentity({
  profile: "hosted",
  origins: ["https://fixture.invalid"],
  now: () => 1,
  async resolve(token) {
    return token === "synthetic-host"
      ? {
          principal: { role: "host", account: owner },
          expiresAt: 10,
          revoked: false,
        }
      : undefined;
  },
});
const assignments: GuestAssignments = {
  async assignment() {
    return undefined;
  },
  async submit() {
    return "missing";
  },
};
function dependencies() {
  let closed = 0;
  return {
    identity: verified,
    owner,
    now: () => 1,
    guestSessions: assignments,
    ownerData: async () => ({
      store: {
        get: async () => undefined,
        list: async () => [],
        legacyList: async () => [],
        cover: async () => undefined,
        saveIfVersion: async () => undefined,
        deleteIfVersion: async () => false,
      } as never,
      hostSessions: {
        add: async () => {},
        setLastDate: async () => false,
        stop: async () => {},
        report: async () => undefined,
        library: async () => ({ warnings: [], reports: [], tasks: [] }),
      },
    }),
    bindRoom: () => ({
      quizzes: { get: async () => undefined } as never,
      saveReport: () => ({ status: "not-written" as const }),
    }),
    closeDependencies: async () => {
      closed++;
    },
    count: () => closed,
  };
}
test("hosted port requires an explicit valid decimal value", () => {
  for (const value of [undefined, "", " ", "-1", "65536", "3.2", "1e3", "foo"])
    assert.throws(() => parseHostedPort(value));
  assert.equal(parseHostedPort("0"), 0);
  assert.equal(parseHostedPort("8080"), 8080);
});
test("hosted lifecycle listens, serves and closes clients and dependencies once", async () => {
  const deps = dependencies();
  const app = await launchHostedProcess(deps, "0", "127.0.0.1");
  const address = app.http.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const shell = await fetch(base + "/");
  assert.equal(shell.status, 200);
  assert.doesNotMatch(await shell.text(), /quiz-hosted-session/);
  assert.equal((await fetch(base + "/health")).status, 404);
  const library = (token?: string) =>
    fetch(base + "/api/library", {
      method: "POST",
      headers: {
        Origin: "https://fixture.invalid",
        "Content-Type": "application/json",
        ...(token && { Authorization: "Bearer " + token }),
      },
      body: "{}",
    });
  assert.equal((await library()).status, 403);
  assert.equal((await library("synthetic-host")).status, 200);

  const client = io(base, {
    transports: ["websocket"],
    extraHeaders: { Origin: "https://fixture.invalid" },
    reconnection: false,
  });
  try {
    await new Promise<void>((resolve) =>
      client.once("connect", () => resolve()),
    );
    assert.equal(
      (await client.timeout(3000).emitWithAck("start", { id: "synthetic" }))
        .error,
      "Host only",
    );
    const disconnected = new Promise<void>((resolve) =>
      client.once("disconnect", () => resolve()),
    );
    await Promise.all([app.close(), app.close()]);
    await disconnected;
    assert.equal(deps.count(), 1);
    assert.equal(app.http.listening, false);
  } finally {
    client.disconnect();
    await app.close();
  }
});
test("missing hosted dependencies fail before listening", async () => {
  const deps = dependencies();
  await assert.rejects(
    launchHostedProcess({ ...deps, owner: "" as AccountId }, "0", "127.0.0.1"),
  );
  await assert.rejects(
    launchHostedProcess(
      { ...deps, identity: undefined as never },
      "0",
      "127.0.0.1",
    ),
  );
  await assert.rejects(
    launchHostedProcess(
      { ...deps, bindRoom: undefined as never },
      "0",
      "127.0.0.1",
    ),
  );
  const unavailable = dependencies();
  await assert.rejects(
    launchHostedProcess(
      { ...unavailable, ownerData: async () => undefined },
      "0",
      "127.0.0.1",
    ),
    /unavailable or incomplete/,
  );
  assert.equal(unavailable.count(), 1);
});

test("an occupied port closes supplied dependencies and preserves the bind error", async () => {
  const { createServer } = await import("node:net");
  const occupied = createServer();
  await new Promise<void>((resolve) =>
    occupied.listen(0, "127.0.0.1", resolve),
  );
  const address = occupied.address();
  assert.ok(address && typeof address === "object");
  const deps = dependencies();
  try {
    await assert.rejects(
      launchHostedProcess(deps, String(address.port), "127.0.0.1"),
      { code: "EADDRINUSE" },
    );
    assert.equal(deps.count(), 1);
  } finally {
    await new Promise<void>((resolve, reject) =>
      occupied.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("signal-managed hosted process rejects the test-only ephemeral port", async () => {
  const deps = dependencies();
  const before = process.listenerCount("SIGTERM");
  await assert.rejects(runHostedProcess(deps, "0", "127.0.0.1"), /nonzero/);
  assert.equal(deps.count(), 1);
  assert.equal(process.listenerCount("SIGTERM"), before);
});

test("hosted cookie HTTP uses the configured origin on the real listener", async () => {
  const deps = dependencies();
  const app = await launchHostedProcess({
    ...deps,
    cookieHttp: {
      origin: "https://fixture.invalid",
      now: () => 1,
      async readSession({ cookie }) {
        return cookie === "fixture=a"
          ? { user: { id: owner }, session: { userId: owner, expiresAt: "2099-01-01T00:00:00.000Z" } }
          : undefined;
      },
    },
  }, "0", "127.0.0.1");
  try {
    const address = app.http.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    assert.match(await (await fetch(base + "/")).text(), /quiz-hosted-session.*cookie/);
    const request = (origin: string, credential?: string) => fetch(base + "/api/library", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", ...(credential ? { Cookie: credential } : {}) },
      body: "{}",
    });
    assert.equal((await request("https://fixture.invalid", "fixture=a")).status, 200);
    assert.equal((await request("https://fixture.invalid")).status, 403);
    assert.equal((await request("https://other.invalid", "fixture=a")).status, 403);
  } finally {
    await app.close();
  }
});
