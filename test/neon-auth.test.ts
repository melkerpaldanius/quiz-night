import { test } from "node:test";
import assert from "node:assert/strict";
import { authAdapterCore } from "../src/neonAuthCore.ts";
import { hostedHttpHandler } from "../src/hostedHttp.ts";
const origin = "https://app.example.invalid";
const config = {
  origin,
  baseUrl:
    "https://ep-test.neonauth.c-10.eu-central-1.aws.neon.tech/quiz_night/auth",
  cookieSecret: "synthetic-only-012345678901234567890",
};
function postAuth(
  core: ReturnType<typeof authAdapterCore>,
  path: string,
  cookie = "",
) {
  return core.authHandler(
    new Request(origin + "/api/auth/" + path, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: "{}",
    }),
  );
}
test("same core handles synthetic sign-in, session, logout and concurrent requests", async () => {
  let active = false;
  const core = authAdapterCore(config, {
    async proxy({ path, request }) {
      assert.equal(new URL(request.url).origin, origin);
      const headers = new Headers({ "Content-Type": "application/json" });
      if (path === "sign-in/email") {
        active = true;
        headers.append("Set-Cookie", "session=synthetic; Secure; HttpOnly");
        headers.append("Set-Cookie", "marker=synthetic; Secure; HttpOnly");
      }
      if (path === "sign-out") {
        active = false;
        headers.append("Set-Cookie", "session=; Secure; Max-Age=0");
        headers.append("Set-Cookie", "marker=; Secure; Max-Age=0");
      }
      return new Response("{}", { headers });
    },
    async session(context) {
      return active && context.cookie.includes("session=synthetic")
        ? {
            user: { id: "a" },
            session: { userId: "a", expiresAt: "2030-01-01T00:00:00Z" },
          }
        : undefined;
    },
  });
  const signed = await postAuth(core, "sign-in/email");
  assert.equal(signed.status, 204);
  assert.equal(signed.headers.getSetCookie().length, 2);
  const cookie = signed.headers
    .getSetCookie()
    .map((x) => x.split(";")[0])
    .join("; ");
  const checks = await Promise.all(
    Array.from({ length: 8 }, () => core.readSession({ origin, cookie })),
  );
  assert.ok(checks.every((x) => x?.user?.id === "a"));
  const bad = await core.authHandler(
    new Request(origin + "/api/auth/sign-out", {
      method: "POST",
      headers: {
        Origin: "https://foreign.invalid",
        "Content-Type": "application/json",
      },
      body: "{}",
    }),
  );
  assert.equal(bad.status, 403);
  const out = await postAuth(core, "sign-out", cookie);
  assert.equal(out.status, 204);
  assert.equal(out.headers.getSetCookie().length, 2);
  assert.equal(await core.readSession({ origin, cookie }), undefined);
});
test("auth core rejects insecure configuration", () => {
  assert.throws(() =>
    authAdapterCore(
      { ...config, baseUrl: "http://127.0.0.1/auth" },
      { proxy: async () => new Response(), session: async () => undefined },
    ),
  );
  assert.throws(() =>
    authAdapterCore(
      { ...config, origin: "http://localhost" },
      { proxy: async () => new Response(), session: async () => undefined },
    ),
  );
});
test("public response is bounded and never returns upstream credential data", async () => {
  let text = '{"token":"synthetic-secret"}';
  const core = authAdapterCore(config, {
    async proxy() {
      return new Response(text, {
        headers: {
          "Content-Type": "application/json",
          "Set-Cookie": "session=synthetic; HttpOnly; Secure",
        },
      });
    },
    async session() {
      return undefined;
    },
  });
  const post = () =>
    core.authHandler(
      new Request(origin + "/api/auth/sign-in/email", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: "{}",
      }),
    );
  const ok = await post();
  assert.equal(ok.status, 204);
  assert.equal(await ok.text(), "");
  assert.equal(ok.headers.get("content-type"), null);
  assert.equal(ok.headers.getSetCookie().length, 1);
  text = "x".repeat(8193);
  const big = await post();
  assert.equal(big.status, 502);
  assert.equal(await big.text(), "");
  const noSession = await core.authHandler(
    new Request(origin + "/api/auth/get-session", {
      headers: { "Sec-Fetch-Site": "same-origin" },
    }),
  );
  assert.equal(noSession.status, 403);
});
test("public concurrency does not consume session verification capacity", async () => {
  let release!: () => void;
  const gate = new Promise<void>((done) => (release = done));
  let entered = 0;
  let ready!: () => void;
  const allEntered = new Promise<void>((done) => (ready = done));
  const core = authAdapterCore(config, {
    async proxy() {
      if (++entered === 16) ready();
      await gate;
      return new Response("{}");
    },
    async session() {
      return {
        user: { id: "a" },
        session: { userId: "a", expiresAt: "2030-01-01T00:00:00Z" },
      };
    },
  });
  const post = () =>
    core.authHandler(
      new Request(origin + "/api/auth/sign-in/email", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: "{}",
      }),
    );
  const pending = Array.from({ length: 16 }, () => post());
  try {
    await allEntered;
    assert.equal((await post()).status, 503);
    assert.equal(
      (await core.readSession({ origin, cookie: "synthetic" }))?.user?.id,
      "a",
    );
  } finally {
    release();
    await Promise.all(pending);
  }
});

test("session verification reserves capacity for host renewal", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const core = authAdapterCore(config, {
    async proxy() { return new Response(); },
    async session() {
      calls++;
      await gate;
      return { user: { id: "a" }, session: { userId: "a", expiresAt: "2030-01-01T00:00:00Z" } };
    },
  });
  const ordinary = Array.from({ length: 14 }, () => core.readSession({ origin, cookie: "synthetic" }));
  await new Promise<void>((resolve) => setImmediate(resolve));
  await assert.rejects(core.readSession({ origin, cookie: "synthetic" }), /temporarily unavailable/);
  const renewal = core.readSession({ origin, cookie: "synthetic", renewal: true });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(calls, 15);
  release();
  await Promise.all([...ordinary, renewal]);
});

test("declared oversized response is discarded before returning 502", async () => {
  let cancelled = false;
  const core = authAdapterCore(config, {
    async proxy() {
      const stream = new ReadableStream({
        cancel() {
          cancelled = true;
        },
      });
      return new Response(stream, { headers: { "Content-Length": "8193" } });
    },
    async session() {
      return undefined;
    },
  });
  const result = await core.authHandler(
    new Request(origin + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: "{}",
    }),
  );
  assert.equal(result.status, 502);
  assert.equal(cancelled, true);
  assert.equal(await result.text(), "");
});

test("session authority failure is not interpreted as a revoked session", async () => {
  const core = authAdapterCore(config, {
    async proxy() { return new Response(); },
    async session() { throw Error("synthetic unavailable"); },
  });
  await assert.rejects(core.readSession({ origin, cookie: "synthetic" }), /Session temporarily unavailable/);
  const handler = hostedHttpHandler(async () => {
    await core.readSession({ origin, cookie: "synthetic" });
    return { status: 200, body: {} };
  });
  const response = await handler(new Request(origin + "/api/library", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}",
  }));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Session temporarily unavailable." });
});

test("login attempts are bounded per normalized account and sign-out remains available", async () => {
  let logins = 0;
  const core = authAdapterCore(config, {
    async proxy({ path, request }) {
      if (path === "sign-in/email") {
        logins++;
        assert.deepEqual(await request.json(), { email: " Host@Example.Invalid ", password: "synthetic" });
      }
      return new Response();
    },
    async session() { return undefined; },
  });
  const login = (email: string) => core.authHandler(new Request(origin + "/api/auth/sign-in/email", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "synthetic" }),
  }));
  for (let i = 0; i < 5; i++) assert.equal((await login(" Host@Example.Invalid ")).status, 204);
  const limited = await login("host@example.invalid");
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "900");
  assert.equal(limited.headers.get("cache-control"), "no-store");
  assert.equal((await postAuth(core, "sign-out", "synthetic")).status, 204);
  assert.equal(logins, 5);
});
