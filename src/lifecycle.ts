export interface LocalApplication {
  close?: () => Promise<void>;
}

type Signal = "SIGINT" | "SIGTERM";

export async function startWithSignals<T extends LocalApplication>(
  start: () => Promise<T>,
  onSignal: (handler: (signal: Signal) => void) => () => void,
  exit: (code: number) => void,
  onCloseError: (error: unknown) => void,
): Promise<T | undefined> {
  let app: T | undefined;
  let stopRequested = false;
  let closing: Promise<void> | undefined;
  const removeSignals = onSignal(stop);

  function close() {
    closing ??= (async () => {
      try {
        await app?.close?.();
      } finally {
        removeSignals();
      }
      exit(0);
    })();
    return closing;
  }

  function stop() {
    stopRequested = true;
    if (app && !closing) void close().catch(onCloseError);
  }

  try {
    app = await start();
  } catch (error) {
    removeSignals();
    throw error;
  }
  if (stopRequested) {
    await close();
    return undefined;
  }
  return app;
}

export function registerProcessSignals(handler: (signal: Signal) => void) {
  const onInterrupt = () => handler("SIGINT");
  const onTerminate = () => handler("SIGTERM");
  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onTerminate);
  return () => {
    process.off("SIGINT", onInterrupt);
    process.off("SIGTERM", onTerminate);
  };
}
