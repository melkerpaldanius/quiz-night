import assert from "node:assert/strict";
import type { Page } from "playwright";

export async function confirmDialog(
  page: Page,
  message: string,
  accepted: boolean,
  action: () => Promise<void>,
) {
  const expected = page.waitForEvent("dialog").then(async (dialog) => {
    const seen = { type: dialog.type(), message: dialog.message() };
    if (accepted) await dialog.accept();
    else await dialog.dismiss();
    return seen;
  });
  const [seen] = await Promise.all([expected, action()]);
  assert.deepEqual(seen, { type: "confirm", message });
}
