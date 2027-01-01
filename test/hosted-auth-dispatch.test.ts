import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { authAdapterCore } from "../src/neonAuthCore.ts";
import { hostedNode } from "../src/hostedNode.ts";
import { composeIdentity, type AccountId } from "../src/identity.ts";

function fixture(auth?: ReturnType<typeof authAdapterCore>) {
  const origin = "https://quiz.example.invalid";
  let calls = 0;
  const unused = () => {
    throw Error("unexpected");
  };
  const identity = composeIdentity({
    profile: "hosted",
    origins: [origin],
    now: Date.now,
    resolve: async () => undefined,
  });
  const node = hostedNode({
    identity,
    owner: "a" as AccountId,
    now: Date.now,
    bindRoom: () => ({
      quizzes: {
        get: unused,
        list: unused,
        legacyList: unused,
        cover: unused,
        deleteIfVersion: unused,
        saveIfVersion: unused,
      },
      saveReport: unused,
    }),
    guestSessions: { assignment: unused, submit: unused },
    ownerData: async () => undefined,
    cookieHttp: {
      origin,
      readSession: auth?.readSession ?? (async () => undefined),
      authHandler:
        auth?.authHandler ??
        (async () => {
          calls++;
          const headers = new Headers();
          headers.append("Set-Cookie", "first=synthetic; Path=/; HttpOnly");
          headers.append(
            "Set-Cookie",
            "second=synthetic; Path=/; Expires=Wed, 01 Jan 2031 00:00:00 GMT",
          );
          return new Response("ok", { headers });
        }),
    },
  });
  return { node, origin, calls: () => calls };
}

test("hosted node dispatches only opt-in auth routes and preserves separate cookies", async (t) => {
  const { node, origin, calls } = fixture();
  t.after(async () => {
    await new Promise<void>((resolve) =>
      node.socketServer.close(() => resolve()),
    );
  });
  node.http.listen(0, "127.0.0.1");
  await once(node.http, "listening");
  const address = node.http.address();
  if (!address || typeof address === "string") throw Error("no port");
  const base = `http://127.0.0.1:${address.port}`;
  const valid = await fetch(base + "/api/auth/sign-in/email", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.getSetCookie().length, 2);
  const bad = await fetch(base + "/api/auth/sign-up/email", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.notEqual(bad.status, 200);
  const foreign = await fetch(base + "/api/auth/sign-out", {
    method: "POST",
    headers: {
      Origin: "https://other.example.invalid",
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(foreign.status, 403);
  const query = await fetch(base + "/api/auth/sign-out?bad=1", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(query.status, 403);
  const missingFetchSite = await fetch(base + "/api/auth/get-session");
  assert.equal(missingFetchSite.status, 403);
  assert.equal(calls(), 1);
});

test("hosted listener uses the bounded synthetic auth core for sign in and out", async (t) => {
  const origin = "https://quiz.example.invalid";
  let signedIn = false;
  const auth = authAdapterCore(
    {
      origin,
      baseUrl:
        "https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth",
      cookieSecret: "synthetic-only-012345678901234567890",
    },
    {
      async proxy({ path }) {
        signedIn = path === "sign-in/email";
        return new Response("{}", {
          headers: {
            "Set-Cookie": signedIn
              ? "session=synthetic; Secure; HttpOnly"
              : "session=; Secure; Max-Age=0",
          },
        });
      },
      async session() {
        return signedIn
          ? {
              user: { id: "owner-a" },
              session: { userId: "owner-a", expiresAt: "2030-01-01T00:00:00Z" },
            }
          : undefined;
      },
    },
  );
  const { node } = fixture(auth);
  t.after(async () => {
    await new Promise<void>((resolve) =>
      node.socketServer.close(() => resolve()),
    );
  });
  node.http.listen(0, "127.0.0.1");
  await once(node.http, "listening");
  const address = node.http.address();
  if (!address || typeof address === "string") throw Error("no port");
  const post = (path: string) =>
    fetch(`http://127.0.0.1:${address.port}/api/auth/${path}`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: "{}",
    });
  const result = await post("sign-in/email");
  assert.equal(result.status, 204);
  assert.equal(result.headers.getSetCookie().length, 1);
  assert.equal(
    (await auth.readSession({ origin, cookie: "session=synthetic" }))?.user?.id,
    "owner-a",
  );
  assert.equal((await post("sign-out")).status, 204);
  assert.equal(
    await auth.readSession({ origin, cookie: "session=synthetic" }),
    undefined,
  );
});
