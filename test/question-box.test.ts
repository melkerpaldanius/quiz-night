import test from "node:test";
import assert from "node:assert/strict";
import { party, room, until } from "./room.ts";
import { questionBox, questionBoxFromSnapshot } from "../src/questionBox.ts";

async function setup() {
  const game = party(room(), "Ari", "Bo");
  const [ari, bo] = game.phones;
  const box = () => game.state().questionBox!;
  const moderate = (action: string, id?: number) =>
    game.control("questionBox", { action, id });
  const ask = (text: unknown) => ari.send("askHost", { pin: game.pin, text });
  const support = (id: number, phone = bo) =>
    phone.send("supportHostQuestion", { pin: game.pin, id });
  await until(() => Boolean(bo.screen.state));
  assert.ok(ask("Before opening").error);
  assert.ok(ari.send("questionBox", { pin: game.pin, action: "open" }).error);
  assert.equal(moderate("open").error, undefined);
  await until(() => bo.screen.state?.questionBox?.remaining === 3);
  return { ...game, box, ari, bo, moderate, ask, support };
}

test("the question box keeps pending messages private and publishes only approved questions", async () => {
  const { phones, box, ari, bo, moderate, ask, support } = await setup();
  assert.ok(ask("  ").error);
  assert.ok(ask("a".repeat(181)).error);
  assert.ok(ask({ any: "object" }).error);
  assert.equal(ask("  What made you laugh?  ").error, undefined);
  await until(() => box().entries.length === 1);
  const [pending] = box().entries;
  assert.equal(pending.text, "What made you laugh?");
  for (const phone of phones)
    assert.ok(!JSON.stringify(phone.screen.events).includes(pending.text));
  assert.ok(moderate("show", pending.id).error);
  assert.ok(support(pending.id).error);

  assert.equal(moderate("approve", pending.id).error, undefined);
  await until(
    () => bo.screen.state?.questionBox?.entries[0]?.text === pending.text,
  );
  assert.equal(box().featured, undefined);
  assert.ok(support(pending.id, ari).error);
  assert.equal(support(pending.id).error, undefined);
  assert.equal(support(pending.id).error, undefined);
  await until(
    () => bo.screen.state?.questionBox?.entries[0]?.supported === true,
  );
  assert.equal(box().entries[0].support, 1);

  assert.equal(moderate("show", pending.id).error, undefined);
  await until(() => box().featured?.text === pending.text);
  assert.equal(bo.screen.state!.questionBox?.featured, undefined);
  assert.equal(moderate("hide").error, undefined);
  await until(() => box().featured === undefined);
  assert.equal(moderate("show", pending.id).error, undefined);
  await until(() => box().featured?.id === pending.id);
  assert.equal(moderate("reject", pending.id).error, undefined);
  await until(() => bo.screen.state?.questionBox?.entries.length === 0);
  assert.equal(box().featured, undefined);
  assert.ok(support(pending.id).error);
});

test("rejoining keeps each guest's limit and support through a closed box and a quiz phase change", async () => {
  const { host, box, ari, bo, moderate, ask, support, pin, device, next } =
    await setup();
  assert.equal(ask("First question?").error, undefined);
  assert.equal(ask("First question?").error, undefined, "a retry is safe");
  assert.equal(ask("A second question?").error, undefined);
  assert.equal(ask("A third question?").error, undefined);
  assert.ok(ask("A fourth question?").error);
  await until(() => box().entries.length === 3);
  const [{ id }] = box().entries;
  assert.equal(moderate("approve", id).error, undefined);
  assert.equal(support(id).error, undefined);

  ari.drop();
  const back = device();
  assert.equal(back.send("join", { pin, token: ari.token }).error, undefined);
  assert.equal(back.screen.state!.questionBox?.remaining, 0);
  assert.ok(!JSON.stringify(back.screen.events).includes("A second question?"));
  assert.ok(back.send("askHost", { pin, text: "A fourth question?" }).error);

  bo.drop();
  const supporter = device();
  assert.equal(
    supporter.send("join", { pin, token: bo.token }).error,
    undefined,
  );
  assert.equal(supporter.screen.state!.questionBox?.entries[0].supported, true);
  assert.equal(moderate("close").error, undefined);
  await until(() => supporter.screen.state?.questionBox?.open === false);
  assert.ok(supporter.send("askHost", { pin, text: "A new question?" }).error);
  assert.ok(supporter.send("supportHostQuestion", { pin, id }).error);
  assert.equal(moderate("open").error, undefined);
  await until(() => supporter.screen.state?.questionBox?.open === true);
  assert.equal(supporter.screen.state!.questionBox?.remaining, 3);

  next();
  assert.equal(host.screen.state?.phase, "question");
  assert.equal(supporter.screen.state!.questionBox?.open, true);
});

test("a removed guest's question and support do not transfer to a new guest with the same name", async () => {
  const game = party(room(), "Ari", "Bo");
  const [ari, bo] = game.phones;
  assert.equal(
    game.control("questionBox", { action: "open" }).error,
    undefined,
  );
  assert.equal(
    ari.send("askHost", { pin: game.pin, text: "A question?" }).error,
    undefined,
  );
  await until(() => game.state().questionBox?.entries.length === 1);
  const id = game.state().questionBox!.entries[0].id;
  assert.equal(
    game.control("questionBox", { action: "approve", id }).error,
    undefined,
  );
  assert.equal(
    bo.send("supportHostQuestion", { pin: game.pin, id }).error,
    undefined,
  );
  assert.equal(game.control("remove", { name: "Ari" }).error, undefined);
  assert.equal(game.control("remove", { name: "Bo" }).error, undefined);

  const newAri = game.device();
  const newBo = game.device();
  assert.equal(
    newAri.send("join", { pin: game.pin, name: "Ari" }).error,
    undefined,
  );
  assert.equal(
    newBo.send("join", { pin: game.pin, name: "Bo" }).error,
    undefined,
  );
  await until(() => newBo.screen.state?.questionBox?.entries.length === 1);
  assert.equal(newAri.screen.state!.questionBox!.remaining, 3);
  assert.equal(newAri.screen.state!.questionBox!.entries[0].mine, false);
  assert.equal(newBo.screen.state!.questionBox!.entries[0].supported, false);
  assert.equal(newBo.screen.state!.questionBox!.entries[0].support, 1);
  assert.equal(
    newAri.send("supportHostQuestion", { pin: game.pin, id }).error,
    undefined,
  );
  game.control("end", { confirmed: true });
});

function lobbyRoom() {
  return room([
    {
      type: "single",
      prompt: "Pick one",
      seconds: 20,
      options: [{ text: "One" }, { text: "Two" }],
      correct: [0],
    },
  ]);
}

async function removedGuestsLobby() {
  const source = lobbyRoom();
  const game = party(source);
  const { pin } = game;
  const control = (action: string, id?: number) =>
    game.control("questionBox", { action, id });
  const joinKey = "a".repeat(32);
  const ari = game.device();
  const bo = game.device();
  const removed = ari.send("join", { pin, name: "Ari", joinKey });
  const supporter = bo.send("join", { pin, name: "Bo" });
  assert.deepEqual(game.host.send("resume", { pin }), { pin });
  assert.deepEqual(control("open"), {});
  assert.deepEqual(ari.send("askHost", { pin, text: "A question?" }), {});
  assert.deepEqual(control("approve", 1), {});
  assert.deepEqual(bo.send("supportHostQuestion", { pin, id: 1 }), {});
  assert.deepEqual(control("show", 1), {});
  await until(() =>
    game.host.screen.events.some(
      ([event, payload]) =>
        event === "progress" && payload.questionBox?.featured?.support === 1,
    ),
  );
  assert.deepEqual(game.control("remove", { name: "Ari" }), {});
  assert.deepEqual(game.control("remove", { name: "Bo" }), {});
  game.host.drop();
  return {
    snapshot: source.takeLobbySnapshot(),
    pin,
    joinKey,
    removed,
    supporter,
  };
}

test("a lobby handoff retains removed box authors and supporters without reviving their credentials", async () => {
  const { snapshot, pin, joinKey, removed, supporter } =
    await removedGuestsLobby();
  assert.equal(snapshot.orphanIds.length, 2);
  const destination = lobbyRoom();
  assert.throws(
    () => destination.restoreLobby({ ...snapshot, orphanIds: [] }),
    /Invalid question box entry/,
  );
  destination.restoreLobby(JSON.parse(JSON.stringify(snapshot)));
  const host = destination.device(true);
  assert.deepEqual(host.send("resume", { pin }), { pin });
  assert.equal(host.screen.state?.questionBox?.featured?.support, 1);
  const newAri = destination.device();
  const newBo = destination.device();
  assert.equal(
    newAri.send("join", { pin, token: removed.token }).error,
    "Please join again",
  );
  assert.equal(
    newBo.send("join", { pin, token: supporter.token }).error,
    "Please join again",
  );
  assert.equal(
    newAri.send("join", { pin, name: "Ari", joinKey }).error,
    "Please join again",
  );
  assert.equal(newAri.send("join", { pin, name: "Ari" }).error, undefined);
  assert.equal(newBo.send("join", { pin, name: "Bo" }).error, undefined);
  await until(() => newBo.screen.state?.questionBox?.entries.length === 1);
  assert.equal(newAri.screen.state?.questionBox?.remaining, 3);
  assert.equal(newAri.screen.state?.questionBox?.entries[0].mine, false);
  assert.equal(newBo.screen.state?.questionBox?.entries[0].supported, false);
  assert.equal(newBo.screen.state?.questionBox?.entries[0].support, 1);
  assert.deepEqual(newAri.send("supportHostQuestion", { pin, id: 1 }), {});
  const payloads = JSON.stringify(
    [host, newAri, newBo].map(({ screen }) => screen.events),
  );
  for (const secret of [
    removed.token!,
    supporter.token!,
    joinKey,
    ...snapshot.orphanIds,
  ])
    assert.equal(payloads.includes(secret), false);
  host.send("end", { pin, confirmed: true });
});

test("question-box snapshots preserve ownership, quota, support and moderation", () => {
  const box = questionBox<string>();
  box.moderate("open", undefined);
  box.submit("ari", "First?");
  box.submit("ari", "Second?");
  box.submit("ari", "Third?");
  box.moderate("approve", 1);
  box.support("bo", 1);
  box.moderate("reject", 2);
  box.moderate("show", 1);
  const snapshot = JSON.parse(JSON.stringify(box.snapshot()));
  const restored = questionBoxFromSnapshot(snapshot, new Set(["ari", "bo"]));
  assert.deepEqual(restored.view(), box.view());
  assert.deepEqual(restored.view("ari"), box.view("ari"));
  assert.deepEqual(restored.view("bo"), box.view("bo"));
  assert.equal(
    restored.submit("ari", "Fourth?"),
    "You have asked all your questions.",
  );
  assert.equal(restored.support("ari", 1), "That is your own question.");
  restored.moderate("close", undefined);
  assert.equal(box.view()?.open, true);
  assert.equal(snapshot.open, true);
});

test("question-box snapshots reject invalid references and malformed state", () => {
  const box = questionBox<string>();
  box.moderate("open", undefined);
  box.submit("ari", "A question?");
  const snapshot = box.snapshot();
  const players = new Set(["ari", "bo"]);
  for (const bad of [
    { ...snapshot, version: 2 },
    { ...snapshot, featured: 1 },
    { ...snapshot, entries: [{ ...snapshot.entries[0], author: "missing" }] },
    { ...snapshot, entries: [{ ...snapshot.entries[0], support: ["ari"] }] },
    { ...snapshot, entries: [snapshot.entries[0], snapshot.entries[0]] },
    {
      ...snapshot,
      entries: [snapshot.entries[0], { ...snapshot.entries[0], id: 2 }],
    },
    { ...snapshot, entries: Array(1) },
    { ...snapshot, entries: [{ ...snapshot.entries[0], support: ["bo"] }] },
    {
      ...snapshot,
      entries: [
        { ...snapshot.entries[0], status: "approved", support: Array(1) },
      ],
    },
  ])
    assert.throws(() => questionBoxFromSnapshot(bad, players));
});

test("question-box hydration discards unrecognized entry fields", () => {
  const box = questionBox<string>();
  box.moderate("open", undefined);
  box.submit("ari", "A question?");
  const snapshot = box.snapshot();
  const altered = {
    ...snapshot,
    entries: [{ ...snapshot.entries[0], injected: { secret: "extra" } }],
  };
  const restored = questionBoxFromSnapshot(altered, new Set(["ari"]));
  assert.deepEqual(restored.snapshot(), snapshot);
});
