import { test } from "node:test";
import assert from "node:assert/strict";
import {
  connectionFailureMessage,
  connectionNotice,
} from "../src/connectionMessage.ts";

test("known server connection reasons get safe, actionable messages", () => {
  assert.match(connectionFailureMessage(new Error("Origin not allowed.")), /approved game link/);
  assert.match(connectionFailureMessage("Host admission failed."), /Host access couldn't be confirmed/);
  assert.equal(
    connectionFailureMessage("io server disconnect"),
    "The game server ended this connection. Reconnect to continue.",
  );
});

test("unknown failures stay neutral and never expose provider text", () => {
  const providerReason = new Error("Venue Wi-Fi failed: vendor details");
  const guest = connectionFailureMessage(providerReason);
  const host = connectionFailureMessage(providerReason, true);
  assert.match(guest, /game connection was interrupted/);
  assert.match(guest, /ask the host for help/);
  assert.match(host, /Check that this computer and the game server are available/);
  assert.doesNotMatch(guest, /Venue Wi-Fi|vendor details/);
  assert.doesNotMatch(host, /Venue Wi-Fi|vendor details/);
  assert.match(connectionFailureMessage(new Error("constructor")), /game connection was interrupted/);
});

test("offline notice preserves manual reconnect after server disconnect", () => {
  const notice = connectionNotice({
    host: false,
    manualReconnect: true,
    busy: false,
    error: connectionFailureMessage("io server disconnect"),
  });
  assert.equal(notice, "The game server ended this connection. Reconnect to continue.");
  assert.match(connectionNotice({
    host: false,
    manualReconnect: true,
    busy: true,
    error: "Previous failure",
  }), /Connecting/);
  assert.doesNotMatch(connectionFailureMessage(new Error("unknown")), /then reconnect/);
  assert.doesNotMatch(connectionFailureMessage("io server disconnect", true), /Reconnect to continue/);
});

test("automatic guest reconnect starts with the visible reconnecting status", () => {
  for (const error of ["", connectionFailureMessage(undefined)]) {
    const notice = connectionNotice({ host: false, manualReconnect: false, busy: false, error });
    assert.match(notice, /^Reconnecting… /);
    assert.match(notice, /Check that the host and game are available/);
    assert.doesNotMatch(notice, /Wi-Fi|Reconnect to continue/);
  }
});
