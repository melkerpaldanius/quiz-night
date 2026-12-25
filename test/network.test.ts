import test from "node:test";
import assert from "node:assert/strict";
import { addresses } from "../src/network.ts";

test("Mac, Windows and Linux Wi-Fi and hotspot interfaces outrank virtual networks", () => {
  const nets = Object.fromEntries(
    [
      "vEthernet (WSL)",
      "en5",
      "Wi-Fi",
      "utun1",
      "en0",
      "wlan0",
      "docker0",
      "Ethernet",
    ].map((name, i) => [
      name,
      [{ family: "IPv4", address: "10.0.0." + (i + 1) }],
    ]),
  );
  assert.deepEqual(
    addresses({
      "vEthernet (WSL)": nets["vEthernet (WSL)"],
      Ethernet: nets.Ethernet,
      "Wi-Fi": nets["Wi-Fi"],
    }),
    ["10.0.0.3", "10.0.0.8", "10.0.0.1"],
  );
  assert.equal(
    addresses({ utun1: nets.utun1, en5: nets.en5, en0: nets.en0 })[0],
    "10.0.0.5",
  );
  assert.equal(
    addresses({ docker0: nets.docker0, wlan0: nets.wlan0 })[0],
    "10.0.0.6",
  );
  assert.deepEqual(
    addresses({
      lo0: [
        { internal: true, family: "IPv4", address: "127.0.0.1" },
        { family: "IPv6", address: "::1" },
      ],
      en0: [{ family: "IPv4", address: "169.254.1.2" }],
    }),
    [],
  );
});

test("Wi-Fi comes first, then a cable, then anything virtual", () => {
  const order = (...names: string[]) =>
    addresses(
      Object.fromEntries(
        names.map((name) => [name, [{ family: "IPv4", address: name }]]),
      ),
    );
  assert.deepEqual(order("docker0", "enp3s0", "wlp2s0"), [
    "wlp2s0",
    "enp3s0",
    "docker0",
  ]);
  assert.deepEqual(order("br-1234", "eth0"), ["eth0", "br-1234"]);
  assert.deepEqual(order("utun1", "en0"), ["en0", "utun1"]);
});
