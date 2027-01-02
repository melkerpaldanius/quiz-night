const connectionFailures = new Map([
  [
    "Origin not allowed.",
    "This page isn't an approved game link. Open the original link or ask the host for the correct one.",
  ],
  [
    "Host admission failed.",
    "Host access couldn't be confirmed. Reopen the host link or ask the game organizer for help.",
  ],
]);

export function connectionFailureMessage(reason: unknown, host = false) {
  const message =
    typeof reason === "string"
      ? reason
      : reason && typeof reason === "object" && "message" in reason
        ? (reason as { message?: unknown }).message
        : undefined;
  if (message === "io server disconnect")
    return host ? "The game server ended this connection. Reopen the host session if needed." : "The game server ended this connection. Reconnect to continue.";
  const known = typeof message === "string" ? connectionFailures.get(message) : undefined;
  if (known) return known;
  return host
    ? "The game connection was interrupted. Check that this computer and the game server are available; reopen the host session if needed."
    : "The game connection was interrupted. Check that the host and game are available. If you still can't rejoin, ask the host for help.";
}

export function connectionNotice({
  host,
  manualReconnect,
  busy,
  error,
}: {
  host: boolean;
  manualReconnect: boolean;
  busy: boolean;
  error: string;
}) {
  if (manualReconnect && busy) return "Connecting…";
  if (error) return error;
  if (manualReconnect)
    return busy ? "Connecting…" : "Disconnected. Reconnect to continue.";
  if (host)
    return "Trying to reconnect to the game. Check this computer and the game server.";
  return "Trying to reconnect to the game. Check that the host and game are available.";
}
