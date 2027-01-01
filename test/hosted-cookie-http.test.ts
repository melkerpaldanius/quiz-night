import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createHostedApi } from "../src/api.ts";
import { hostedCookieHttp } from "../src/hostedCookieHttp.ts";
import type { HostedIdentity } from "../src/identity.ts";
import { OwnerScopedStore, asyncQuizStorage } from "../src/store.ts";
import { draft, question } from "./evening.ts";

const origin = "https://quiz.example.invalid";
const time = Date.now();
const expiresAt = new Date(time + 60_000).toISOString();
const unused = () => {
  throw Error("unexpected");
};

function fixtureApi(
  identity: HostedIdentity,
  stores: Map<string, OwnerScopedStore>,
) {
  return createHostedApi({
    identity,
    now: () => time,
    guestSessions: {
      assignment: async (id) =>
        id === "link"
          ? {
              quiz: draft({ title: "Guest", questions: [question()] }),
              until: undefined,
            }
          : undefined,
      submit: unused,
    },
    async ownerData(owner) {
      const store = stores.get(owner);
      return (
        store && {
          store: asyncQuizStorage(store),
          hostSessions: {
            add: unused,
            setLastDate: unused,
            stop: unused,
            report: unused,
            library: unused,
          },
        }
      );
    },
  });
}

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "cookie-http-"));
  const a = new OwnerScopedStore(dir, "a");
  const b = new OwnerScopedStore(dir, "b");
  t.after(() => {
    a.close();
    b.close();
    rmSync(dir, { recursive: true, force: true });
  });
  a.save(draft({ id: "shared", title: "Owner A" }));
  b.save(draft({ id: "shared", title: "Owner B" }));
  a.save(draft({ id: "private-a", title: "Private A" }));
  const stores = new Map([
    ["a", a],
    ["b", b],
  ]);
  let calls = 0;
  let release!: () => void;
  const both = new Promise<void>((resolve) => {
    release = resolve;
  });
  const handler = hostedCookieHttp({
    origins: [origin],
    now: () => time,
    async readSession({ cookie }) {
      calls++;
      if (calls === 2) release();
      if (calls <= 2) await both;
      const id =
        cookie === "synthetic=a" ? "a" : cookie === "synthetic=b" ? "b" : "";
      return id
        ? { user: { id }, session: { userId: id, expiresAt } }
        : undefined;
    },
    createApi: (identity) => fixtureApi(identity, stores),
  });
  return { handler, calls: () => calls };
}

function request(
  action: string,
  cookie?: string,
  source: string | undefined = origin,
  body: object = { id: "shared", owner: "b" },
  extra: Record<string, string> = {},
) {
  return new Request(origin + "/api/" + action, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(source && { Origin: source }),
      ...(cookie && { Cookie: cookie }),
      ...extra,
    },
    body: JSON.stringify(body),
  });
}

async function assertOriginDenials(
  handler: ReturnType<typeof hostedCookieHttp>,
  calls: () => number,
) {
  const before = calls();
  assert.equal(
    (
      await handler(
        request("quiz", "synthetic=a", "https://other.example.invalid"),
      )
    ).status,
    403,
  );
  assert.equal((await handler(request("quiz", "synthetic=a", ""))).status, 403);
  const differentDestination = new Request(
    "https://other.example.invalid/api/quiz",
    {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: "synthetic=a",
        "Content-Type": "application/json",
      },
      body: "{}",
    },
  );
  assert.equal((await handler(differentDestination)).status, 403);
  assert.equal(
    (
      await handler(
        request(
          "quiz",
          "synthetic=a",
          origin,
          {},
          { Authorization: "Bearer fake" },
        ),
      )
    ).status,
    403,
  );
  assert.equal(calls(), before);
}

test("cookie HTTP binds concurrent sessions to their own owner and keeps guests anonymous", async (t) => {
  const { handler, calls } = fixture(t);
  const [a, b] = await Promise.all([
    handler(request("quiz", "synthetic=a")),
    handler(request("quiz", "synthetic=b")),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal((await a.json()).quiz.title, "Owner A");
  assert.equal((await b.json()).quiz.title, "Owner B");
  assert.equal(
    (await handler(request("quiz", "synthetic=b", origin, { id: "private-a" })))
      .status,
    404,
  );
  assert.equal((await handler(request("quiz"))).status, 403);
  assert.equal(
    (await handler(request("quiz", "synthetic=unknown"))).status,
    403,
  );
  const guest = await handler(
    request("task", undefined, origin, { id: "link" }),
  );
  assert.equal(guest.status, 200);
  assert.deepEqual((await guest.json()).questions[0].correct, []);
  await assertOriginDenials(handler, calls);
});

test("cookie HTTP fails closed on invalid, expired, unavailable and overdue sessions", async () => {
  let session: unknown = {
    user: { id: "a" },
    session: { userId: "b", expiresAt },
  };
  let elapsed = 0;
  const handler = hostedCookieHttp({
    origins: [origin],
    now: () => time,
    monotonic: () => elapsed,
    timeoutMs: 5,
    readSession: async () => session as never,
    createApi: (identity) => async (_action, call) => ({
      status: (await identity.identifyHost(call)) ? 200 : 403,
      body: {},
    }),
  });
  assert.equal((await handler(request("quiz", "synthetic=a"))).status, 403);
  session = {
    user: { id: "a" },
    session: { userId: "a", expiresAt: new Date(time - 1).toISOString() },
  };
  assert.equal((await handler(request("quiz", "synthetic=a"))).status, 403);
  session = undefined;
  assert.equal((await handler(request("quiz", "synthetic=a"))).status, 403);
  session = { user: { id: "a" }, session: { userId: "a", expiresAt } };
  const unavailable = hostedCookieHttp({
    origins: [origin],
    now: () => time,
    readSession: async () => { throw Error("synthetic provider unavailable"); },
    createApi: (identity) => async (_action, call) => ({
      status: (await identity.identifyHost(call)) ? 200 : 403,
      body: {},
    }),
  });
  const temporary = await unavailable(request("quiz", "synthetic=a"));
  assert.equal(temporary.status, 503);
  assert.equal(temporary.headers.get("cache-control"), "no-store");
  assert.deepEqual(await temporary.json(), { error: "Session temporarily unavailable." });
  session = { user: { id: "a" }, session: { userId: "a", expiresAt } };
  const overdue = hostedCookieHttp({
    origins: [origin],
    now: () => time,
    timeoutMs: 5,
    monotonic: () => elapsed,
    readSession: async () => {
      elapsed = 5;
      return session as never;
    },
    createApi: (identity) => async (_action, call) => ({
      status: (await identity.identifyHost(call)) ? 200 : 403,
      body: {},
    }),
  });
  const late = await overdue(request("quiz", "synthetic=a"));
  assert.equal(late.status, 503);
  assert.equal(late.headers.get("cache-control"), "no-store");
});

test("cookie HTTP bounds pending checks and conceals lookup errors", async () => {
  for (const readSession of [
    async () => {
      throw Error("synthetic-private-detail");
    },
    () => new Promise<undefined>(() => {}),
  ]) {
    const handler = hostedCookieHttp({
      origins: [origin],
      timeoutMs: 5,
      readSession,
      createApi: (identity) => async (_action, call) => ({
        status: (await identity.identifyHost(call)) ? 200 : 403,
        body: {},
      }),
    });
    const response = await handler(request("quiz", "synthetic=a"));
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(
      JSON.stringify(await response.json()).includes(
        "synthetic-private-detail",
      ),
      false,
    );
  }
});
