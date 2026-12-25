// On-demand smoke check against the Mac's actual network address.
import { chromium } from "playwright";
import { PNG } from "pngjs";
import jsQR from "jsqr";
import assert from "node:assert/strict";
import { launch, addresses } from "../src/server.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
assert.ok(addresses().length, "Connect to Wi-Fi first");
const app = await launch(mkdtempSync(tmpdir() + "/lan-"), 0);
const browser = await chromium.launch({ channel: "chrome" });
try {
  const host = await browser.newPage();
  const phone = await browser.newPage({
    viewport: { width: 375, height: 750 },
  });
  const scan = async () => {
    const png = PNG.sync.read(await host.locator(".network img").screenshot());
    return jsQR(new Uint8ClampedArray(png.data), png.width, png.height).data;
  };
  await host.goto(app.url);
  await host.getByText("Connect", { exact: true }).click();
  const check = await scan();
  assert.equal(new URL(check).hostname, addresses()[0]);
  await phone.goto(check);
  await phone.getByText(/Connected to Quiz Night/).waitFor();
  await phone.goto(new URL(check).origin);
  await phone.getByLabel("Game PIN").waitFor();
  await host.getByText("Library", { exact: true }).click();
  await host.getByText("Start game").click();
  await phone.goto(await scan());
  await phone.getByLabel("Nickname").fill("Sam");
  await phone.getByText("Join game").click();
  await host.getByText("1 joined").waitFor();
  console.log(
    "Decoded rendered connection and session QR codes and joined through " +
      new URL(check).hostname +
      " on the same computer.",
  );
} finally {
  await browser.close();
  await app.close();
}
