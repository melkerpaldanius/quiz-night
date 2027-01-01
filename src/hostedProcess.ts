import { hostedNode } from "./hostedNode.ts";
import { registerProcessSignals, startWithSignals } from "./lifecycle.ts";

type Wiring = Parameters<typeof hostedNode>[0] & {
  closeDependencies: () => Promise<void>;
};

export function parseHostedPort(value: string | undefined) {
  if (!value || !/^\d+$/.test(value)) throw Error("A valid PORT is required.");
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port > 65535)
    throw Error("PORT must be between 0 and 65535.");
  return port;
}

function hasMethods(value: unknown, methods: string[]) {
  return (
    !!value &&
    typeof value === "object" &&
    methods.every(
      (name) => typeof (value as Record<string, unknown>)[name] === "function",
    )
  );
}

function validateWiring(wiring: Wiring) {
  if (
    !wiring ||
    typeof wiring.owner !== "string" ||
    !wiring.owner ||
    wiring.identity?.profile !== "hosted" ||
    !hasMethods(wiring.identity, [
      "allowsOrigin",
      "identifyHost",
      "authorize",
    ]) ||
    !hasMethods(wiring.guestSessions, ["assignment", "submit"]) ||
    typeof wiring.ownerData !== "function" ||
    typeof wiring.bindRoom !== "function" ||
    typeof wiring.now !== "function" ||
    typeof wiring.closeDependencies !== "function"
  )
    throw Error("Complete hosted wiring is required.");
}

async function validateAdapters(wiring: Wiring) {
  const data = await wiring.ownerData(wiring.owner);
  if (
    !data ||
    !hasMethods(data.store, [
      "get",
      "list",
      "legacyList",
      "cover",
      "saveIfVersion",
      "deleteIfVersion",
    ]) ||
    !hasMethods(data.hostSessions, [
      "add",
      "setLastDate",
      "stop",
      "report",
      "library",
    ])
  )
    throw Error("Owner storage is unavailable or incomplete.");
  const bound = wiring.bindRoom(wiring.owner);
  if (
    !bound ||
    !hasMethods(bound.quizzes, ["get"]) ||
    typeof bound.saveReport !== "function"
  )
    throw Error("Room wiring is unavailable or incomplete.");
  return bound;
}

async function launch(
  wiring: Wiring,
  portValue: string | undefined,
  host: string,
  allowEphemeral: boolean,
) {
  let node: ReturnType<typeof hostedNode> | undefined;
  try {
    validateWiring(wiring);
    const port = parseHostedPort(portValue);
    if (!allowEphemeral && port === 0)
      throw Error("Hosted PORT must be nonzero.");
    if (!host || host.trim() !== host) throw Error("A bind host is required.");
    const bound = await validateAdapters(wiring);
    node = hostedNode({
      ...wiring,
      bindRoom: wiring.multiRoom ? wiring.bindRoom : () => bound,
    });
    await new Promise<void>((resolve, reject) => {
      node!.http.once("error", reject);
      node!.http.listen(port, host, () => {
        node!.http.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    try {
      if (node) await node.socketServer.close();
    } finally {
      if (typeof wiring?.closeDependencies === "function")
        await wiring.closeDependencies();
    }
    throw error;
  }
  const running = node;
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      try {
        await running.socketServer.close();
      } finally {
        await wiring.closeDependencies();
      }
    })());
  return { http: running.http, close };
}

// Port 0 is reserved for local tests that explicitly manage the listener.
export function launchHostedProcess(
  wiring: Wiring,
  port: string | undefined,
  host: string,
) {
  return launch(wiring, port, host, true);
}

// The caller supplies real trusted adapters; this module supplies no identity or storage defaults.
export function runHostedProcess(
  wiring: Wiring,
  port: string | undefined,
  host: string,
) {
  return startWithSignals(
    () => launch(wiring, port, host, false),
    registerProcessSignals,
    (code) => process.exit(code),
    () => {
      console.error("Could not stop hosted Quiz Night.");
      process.exitCode = 1;
    },
  );
}
