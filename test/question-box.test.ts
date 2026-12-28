import test from "node:test";
import assert from "node:assert/strict";
import { party, room, until } from "./room.ts";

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
