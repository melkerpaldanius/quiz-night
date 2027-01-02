import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { io } from "socket.io-client";
import { authAdapterCore } from "../src/neonAuthCore.ts";
import { neonAuthAdapter } from "../src/neonAuth.ts";
import type { SessionCookieSelector } from "../src/hostedAuthContext.ts";
import { hostedNode } from "../src/hostedNode.ts";
import { composeIdentity, type AccountId } from "../src/identity.ts";

test("Neon sessions require an explicit verified-email claim", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let claim: unknown = true;
  globalThis.fetch = async () => Response.json({
    user: { id: "a", emailVerified: claim },
    session: { userId: "a", expiresAt: "2099-01-01T00:00:00Z" },
  });
  const origin = "https://quiz.example.invalid";
  const auth = neonAuthAdapter({
    origin,
    baseUrl: "https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth",
    cookieSecret: "synthetic-only-012345678901234567890",
  });
  const read = () => auth.readSession({ origin, cookie: "__Secure-neon-auth.session_token=synthetic" });
  assert.equal((await read())?.user?.id, "a");
  for (claim of [false, undefined, null, "true", 1]) assert.equal(await read(), undefined);
});

function fixture(auth?: ReturnType<typeof authAdapterCore> & {
  selectSessionCookie?: SessionCookieSelector;
  enrollmentBaseUrl?: string;
  recoveryBaseUrl?: string;
}) {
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
      enrollmentBaseUrl: auth?.enrollmentBaseUrl,
      recoveryBaseUrl: auth?.recoveryBaseUrl,
      selectSessionCookie: auth?.selectSessionCookie,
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

async function listen(t: TestContext, node: ReturnType<typeof hostedNode>) {
  t.after(async () => {
    await new Promise<void>((resolve) => node.socketServer.close(() => resolve()));
  });
  node.http.listen(0, "127.0.0.1");
  await once(node.http, "listening");
  const address = node.http.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

test("host enrollment is absent by default and permits only a validated Neon origin", async (t) => {
  const origin = "https://quiz.example.invalid";
  const baseUrl = "https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth";
  const auth = neonAuthAdapter({ origin, baseUrl, cookieSecret: "synthetic-only-012345678901234567890" });
  const off = fixture(auth);
  const offBase = await listen(t, off.node);
  const offResponse = await fetch(offBase);
  assert.doesNotMatch(await offResponse.text(), /name="quiz-enrollment"/);
  assert.match(offResponse.headers.get("content-security-policy") ?? "", /connect-src 'self';/);
  assert.equal((await fetch(`${offBase}/neon-enrollment.js`, { headers: { Origin: origin } })).status, 404);
  const on = fixture({ ...auth, enrollmentBaseUrl: baseUrl });
  const onBase = await listen(t, on.node);
  const onResponse = await fetch(onBase);
  assert.match(await onResponse.text(), /name="quiz-enrollment"/);
  assert.ok(onResponse.headers.get("content-security-policy")?.includes(new URL(baseUrl).origin));
  assert.equal((await fetch(`${onBase}/neon-enrollment.js`)).status, 200);
  assert.throws(() => fixture({ ...auth, enrollmentBaseUrl: 'https://evil.invalid/"/auth' }), /Invalid enrollment URL/);
});

test("recovery has an independent default-off flag and validated origin", async (t) => {
  const origin = "https://quiz.example.invalid";
  const baseUrl = "https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth";
  const auth = neonAuthAdapter({ origin, baseUrl, cookieSecret: "synthetic-only-012345678901234567890" });
  const off = await fetch(await listen(t, fixture(auth).node));
  assert.doesNotMatch(await off.text(), /quiz-recovery/);
  const on = await fetch(await listen(t, fixture({ ...auth, recoveryBaseUrl: baseUrl }).node));
  const html = await on.text();
  assert.match(html, /quiz-recovery/);
  assert.doesNotMatch(html, /quiz-enrollment/);
  assert.ok(on.headers.get("content-security-policy")?.includes(new URL(baseUrl).origin));
  assert.throws(() => fixture({ ...auth, recoveryBaseUrl: "https://other.invalid/auth" }), /Invalid enrollment URL/);
});

test("verified Neon sessions alone reach protected HTTP and host sockets", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith("https://ep-test.neonauth.")) return originalFetch(input, init);
    const cookie = new Headers(init?.headers).get("cookie") ?? "";
    const token = cookie.split("=").at(-1);
    const claims: Record<string, unknown> = { yes: true, no: false, malformed: "true" };
    return Response.json({ user: { id: "a", emailVerified: claims[token ?? ""] },
      session: { userId: "a", expiresAt: "2099-01-01T00:00:00Z" } });
  };
  const origin = "https://quiz.example.invalid";
  const auth = neonAuthAdapter({ origin,
    baseUrl: "https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth",
    cookieSecret: "synthetic-only-012345678901234567890" });
  const { node } = fixture(auth);
  const base = await listen(t, node);
  for (const token of ["yes", "no", "missing", "malformed"]) {
    const cookie = `__Secure-neon-auth.session_token=${token}`;
    const response = await originalFetch(`${base}/api/nonexistent`, { method: "POST",
      headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(response.status, token === "yes" ? 404 : 403);
    const socket = io(base, { auth: { intent: "host" },
      extraHeaders: { Origin: origin, Cookie: cookie }, reconnection: false, transports: ["websocket"] });
    const result = await new Promise<boolean>((resolve) => {
      socket.once("connect", () => resolve(true));
      socket.once("connect_error", () => resolve(false));
    });
    assert.equal(result, token === "yes");
    socket.disconnect();
  }
});

test("hosted node dispatches only opt-in auth routes and preserves separate cookies", async (t) => {
  const { node, origin, calls } = fixture();
  const base = await listen(t, node);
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
  const base = await listen(t, node);
  const post = (path: string) =>
    fetch(`${base}/api/auth/${path}`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: path === "sign-in/email" ? JSON.stringify({ email: "host@example.invalid", password: "synthetic" }) : "{}",
    });
  const endpoint = `${base}/api/auth/sign-in/email`;
  for (const body of [Buffer.from("{"), Buffer.from([0xff]), Buffer.from('{"email":"a@example.invalid","email":"b@example.invalid","password":"x"}')]) {
    const invalid = await fetch(endpoint, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body });
    assert.equal(invalid.status, 400);
    assert.equal(signedIn, false);
  }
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

test("a session lookup overlapping sign-out is discarded if unrelated cookies differ", async (t) => {
  const origin = "https://quiz.example.invalid";
  const cookie = "__Secure-neon-auth.session_token=synthetic.A+/=";
  const admissionCookie = `theme=dark; ${cookie}`;
  const signOutCookie = `${cookie.replace("+/=", "%2B%2F%3D")}; theme=light`;
  const selectSessionCookie = neonAuthAdapter({
    origin,
    baseUrl: "https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth",
    cookieSecret: "synthetic-only-012345678901234567890",
  }).selectSessionCookie;
  const session = { user: { id: "a" }, session: { userId: "a", expiresAt: "2099-01-01T00:00:00Z" } };
  const started = Promise.withResolvers<void>();
  const snapshot = Promise.withResolvers<typeof session>();
  let signedOut = false;
  const auth = {
    origin,
    selectSessionCookie,
    async readSession(context: { cookie: string }) {
      if (signedOut) return;
      assert.equal(context.cookie, admissionCookie);
      started.resolve();
      return snapshot.promise;
    },
    async authHandler(request: Request) {
      assert.equal(request.headers.get("cookie"), signOutCookie);
      signedOut = true;
      return new Response(null, { status: 204 });
    },
  };
  const { node } = fixture(auth);
  const base = await listen(t, node);
  const socket = io(base, {
    auth: { intent: "host" },
    extraHeaders: { Origin: origin, Cookie: admissionCookie },
    reconnection: false,
    transports: ["websocket"],
  });
  t.after(() => socket.disconnect());
  const outcome = Promise.withResolvers<string>();
  socket.once("connect", () => outcome.resolve("connected"));
  socket.once("connect_error", (error) => outcome.resolve(error.message));
  await started.promise;
  const postSignOut = (header: string) => fetch(base + "/api/auth/sign-out", {
    method: "POST",
    headers: { Origin: origin, Cookie: header, "Content-Type": "application/json" },
    body: "{}",
  });
  const duplicate = await postSignOut(`${cookie}; ${cookie}`);
  assert.equal(duplicate.status, 403);
  assert.equal(signedOut, false);
  const response = await postSignOut(signOutCookie);
  assert.equal(response.status, 204);
  snapshot.resolve(session);
  assert.equal(await outcome.promise, "Host admission failed.");
});

test("the pinned SDK selector requires one unambiguous session cookie", () => {
  const { selectSessionCookie } = neonAuthAdapter({
    origin: "https://quiz.example.invalid",
    baseUrl: "https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth",
    cookieSecret: "synthetic-only-012345678901234567890",
  });
  const name = "__Secure-neon-auth.session_token";
  const primary = `${name}=synthetic.A+/=`;
  assert.equal(selectSessionCookie(`theme=dark; ${name}="synthetic.A%2B%2F%3D"`), "synthetic.A+/=");
  assert.equal(selectSessionCookie(`${primary}; theme=light`), "synthetic.A+/=");
  assert.equal(selectSessionCookie("theme=dark"), undefined);
  for (const cookie of [
    `${primary}; ${name}=alternate`,
    `${name}; ${primary}`,
    `${name}=`,
    `${name}=synthetic.A%252B`,
    `${name}=synthetic%3Bextra`,
    `${primary}; __Secure-neon-auth.local.session_data=synthetic%3Bextra`,
  ]) {
    assert.equal(selectSessionCookie(cookie), null);
  }
});
