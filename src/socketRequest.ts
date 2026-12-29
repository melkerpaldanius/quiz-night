// The request protocol uses one object payload followed by an acknowledgement.
// Notifications such as picturesReady have their own optional-ack contract.
export function listenRequest<Reply>(
  connection: {
    on(event: string, handler: (...args: unknown[]) => void): unknown;
  },
  event: string,
  handle: (body: Record<string, unknown>) => Reply | Promise<Reply>,
) {
  connection.on(event, (...args) => {
    const ack = args.pop();
    if (typeof ack !== "function") return;
    const [body] = args;
    if (
      args.length !== 1 ||
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    )
      return ack({ error: "Invalid message" });
    const result = handle(body as Record<string, unknown>);
    if (result instanceof Promise)
      void result.then(
        (value) => ack(value),
        () => ack({ error: "Game unavailable" }),
      );
    else ack(result);
  });
}
