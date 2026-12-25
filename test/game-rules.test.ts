import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { Server } from "socket.io";
import { games } from "../src/game.ts";
import type { Question, Report, State } from "../src/types.ts";
import { item } from "./question.ts";

type Reply = { error?: string; pin?: string; token?: string };
type Handler = (body: object, ack: (reply: Reply) => void) => void;

// Plays against the game rules directly, without a server or a network.
function room(questions: Question[] = [item()]) {
  const quiz = { id: "rules", title: "Rules", theme: "#005050", music: false };
  const reports: Report[] = [];
  let connect: (socket: object) => void = () => {};
  const io = {
    httpServer: { once() {} },
    on: (_event: string, run: typeof connect) => (connect = run),
  };
  games(
    io as unknown as Server,
    () => ({ ...quiz, questions }),
    (report) => reports.push(report),
    undefined,
    { lockedMs: 0, spotlightMs: 0 },
  );
  function device(host = false) {
    const handlers = new Map<string, Handler>();
    const screen: { state?: State } = {};
    connect({
      id: String(Math.random()),
      data: { host },
      on: (event: string, run: Handler) => handlers.set(event, run),
      emit: (event: string, state: State) => {
        if (event === "state") screen.state = state;
      },
    });
    function send(event: string, body: object) {
      let reply: Reply = {};
      handlers.get(event)!(body, (ack) => (reply = ack));
      return reply;
    }
    return { screen, send };
  }
  return { device, reports };
}

test("a name is taken regardless of capitals and outer spaces", () => {
  const { device } = room();
  const { pin } = device(true).send("start", { id: "rules" });
  assert.ok(device().send("join", { pin, name: "Åsa" }).token);
  for (const name of ["Åsa", "åSA", "  Åsa "])
    assert.match(device().send("join", { pin, name }).error ?? "", /taken/);
  assert.ok(device().send("join", { pin, name: "Asa" }).token);
});

// A bug that test/ephyra found. To fix it, remove `todo` first.
test("two names that look the same cannot both join", { todo: true }, () => {
  const { device } = room();
  const { pin } = device(true).send("start", { id: "rules" });
  const name = "Åsa";
  const first = { pin, name: name.normalize("NFC") };
  assert.ok(device().send("join", first).token);
  const second = { pin, name: name.normalize("NFD") };
  assert.match(device().send("join", second).error ?? "", /taken/);
});

test("the order of anonymous votes does not follow the order of the players", async () => {
  const rounds = 20;
  const { device, reports } = room(
    Array.from({ length: rounds }, () => item(4, "anonymous", [])),
  );
  const host = device(true);
  const { pin } = host.send("start", { id: "rules" });
  const votes = [0, 1, 2, 3, 0, 1];
  const phones = votes.map((_, i) => {
    const phone = device();
    phone.send("join", { pin, name: "Player " + i });
    return phone;
  });
  const next = () => {
    const { index, phase } = host.screen.state!;
    assert.equal(host.send("next", { pin, index, phase }).error, undefined);
  };
  for (let index = 0; index < rounds; index++) {
    next();
    votes.forEach((choice, i) =>
      phones[i].send("vote", { index, answer: [choice] }),
    );
    next();
    while (host.screen.state!.phase !== "results") await delay(1);
  }
  next();
  const orders = reports[0].rounds.map(({ results }) =>
    results.map((r) => Number((r.answer as number[])[0])),
  );
  for (const order of orders)
    assert.deepEqual([...order].sort(), [...votes].sort(), "every vote counts");
  // Twenty untouched shuffles in a row are practically impossible.
  assert.ok(orders.some((order) => order.join() !== votes.join()));
  host.send("end", { pin, index: rounds - 1, phase: "finished" });
});
