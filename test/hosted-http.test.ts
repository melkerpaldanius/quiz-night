import assert from "node:assert/strict";
import { test } from "node:test";
import { createHostedApi } from "../src/api.ts";
import { hostedHttpHandler } from "../src/hostedHttp.ts";
import {
  composeIdentity,
  type AccountId,
  type RoomId,
} from "../src/identity.ts";
import type { AsyncQuizStorage } from "../src/store.ts";
import { draft, question } from "./evening.ts";

const origin = "https://quiz.example";
const unused = () => {
  throw Error("internal fixture detail");
};

function guestSessions(onSubmit: () => void) {
  return {
    async assignment(id: string) {
      if (id === "link")
        return { quiz: draft({ title: "Guest", questions: [question()] }), until: undefined };
    },
    async submit(_id: string, _attempt: unknown, report: unknown) {
      if (report) onSubmit();
      return report ? 1000 : "invalid" as const;
    },
  };
}

function fixture() {
  const selected: AccountId[] = [];
  let submissions = 0;
  const identity = composeIdentity({
    profile: "hosted",
    origins: [origin],
    now: () => 1,
    async resolve(credential) {
      if (credential === "display")
        return {
          principal: { role: "display", room: "room" as RoomId },
          expiresAt: 2,
          revoked: false,
        };
      if (credential !== "a" && credential !== "b") return;
      return {
        principal: { role: "host", account: credential as AccountId },
        expiresAt: 2,
        revoked: false,
      };
    },
  });
  const api = createHostedApi({
    identity,
    now: () => 1,
    guestSessions: guestSessions(() => submissions++),
    async ownerData(owner) {
      selected.push(owner);
      const store: AsyncQuizStorage = {
        get: async (id) => draft({ id, title: owner, questions: [question()] }),
        cover: unused,
        list: unused,
        legacyList: unused,
        saveIfVersion: unused,
        deleteIfVersion: unused,
      };
      return {
        store,
        hostSessions: {
          add: unused,
          setLastDate: unused,
          stop: unused,
          report: unused,
          library: unused,
        },
      };
    },
  });
  return { handle: hostedHttpHandler(api), selected, submissions: () => submissions };
}

function post(
  action: string,
  body = "{}",
  overrides: Record<string, string> = {},
) {
  return new Request(origin + "/api/" + action, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      ...overrides,
    },
    body,
  });
}

test("Request transport reads verified credentials and ignores owner assertions", async () => {
  const { handle, selected } = fixture();
  for (const [credential, title] of [
    ["bEaReR a", "a"],
    ["Bearer b", "b"],
  ]) {
    const response = await handle(
      post("quiz", '{"id":"shared","owner":"elsewhere"}', {
        Authorization: credential,
        "X-Owner": "other",
      }),
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal((await response.json()).quiz.title, title);
  }
  assert.deepEqual(selected, ["a", "b"]);
  for (const action of ["bootstrap", "pair", "redeem", "network", "generate"])
    assert.equal(
      (await handle(post(action, "{}", { Authorization: "Bearer a" }))).status,
      404,
    );
  assert.deepEqual(selected, ["a", "b"]);
  const failed = await handle(
    post("library", "{}", { Authorization: "Bearer a" }),
  );
  assert.equal(failed.status, 500);
  assert.equal(failed.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await failed.json(), { error: "Request failed." });
});

test("an anonymous guest link works only without malformed or invalid credentials", async () => {
  const { handle, selected } = fixture();
  const task = await handle(post("task", '{"id":"link"}'));
  assert.equal(task.status, 200);
  assert.deepEqual((await task.json()).questions[0].correct, []);
  for (const Authorization of [
    "",
    "Bearer",
    "Basic a",
    "Bearer a,b",
    "Bearer a, Bearer b",
    "Bearer unknown",
    "Bearer display",
  ])
    assert.equal(
      (await handle(post("task", '{"id":"link"}', { Authorization }))).status,
      403,
    );
  for (const source of ["null", "https://elsewhere.example"])
    assert.equal(
      (await handle(post("task", '{"id":"link"}', { Origin: source }))).status,
      403,
    );
  const absentOrigin = new Request(origin + "/api/quiz", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer a" },
    body: "{}",
  });
  assert.equal((await handle(absentOrigin)).status, 403);
  assert.deepEqual(selected, []);
});

test("Request transport rejects bad routes, methods, JSON and streamed oversized bodies", async () => {
  const { handle, selected } = fixture();
  const method = await handle(new Request(origin + "/api/quiz"));
  assert.equal(method.status, 405);
  assert.equal(method.headers.get("Allow"), "POST");
  assert.equal((await handle(post("quiz/more"))).status, 404);
  assert.equal(
    (await handle(post("quiz", "{}", { "Content-Type": "text/plain" }))).status,
    415,
  );
  for (const body of ["", "{", "null", "[]", "1"])
    assert.equal((await handle(post("quiz", body))).status, 400);
  const max = 9 * 1024 * 1024;
  assert.equal(
    (await handle(post("quiz", "{}", { "Content-Length": String(max + 1) })))
      .status,
    413,
  );
  assert.equal(
    (await handle(post("quiz", '{"padding":"' + "a".repeat(max - 14) + '"}')))
      .status,
    403,
  );
  let sent = 0;
  const chunk = new Uint8Array(1024 * 1024).fill(32);
  const streaming = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunk);
      if (++sent === 11) controller.close();
    },
  });
  const init = {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      "Content-Length": "1",
    },
    body: streaming,
    duplex: "half" as const,
  };
  const oversized = await handle(new Request(origin + "/api/quiz", init));
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(selected, []);
});


test("host and guest requests respect the declared body limit before dispatch", async () => {
  const { handle, selected, submissions } = fixture();
  const owner = { Authorization: "Bearer a" };
  const quiz = '{"id":"shared"}';
  const answer = '{"id":"link","name":"Guest","answers":[[0]]}';
  const oversized = { "Content-Length": String(9 * 1024 * 1024 + 1) };
  assert.equal((await handle(post("quiz", quiz, { ...owner, ...oversized }))).status, 413);
  assert.equal((await handle(post("submit", answer, oversized))).status, 413);
  assert.deepEqual(selected, []);
  assert.equal(submissions(), 0);
  assert.equal((await handle(post("quiz", quiz, owner))).status, 200);
  const response = await handle(post("submit", answer));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { score: 1000 });
  assert.deepEqual(selected, ["a"]);
  assert.equal(submissions(), 1);
});
