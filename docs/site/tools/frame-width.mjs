/**
 * Fails a picture whose embedded pages are laid out at another width than their frame has. Google Chrome does
 * that to an isolated sandboxed frame under an emulated device scale (Playwright's deviceScaleFactor): at 1.5 a
 * 666 px frame is 444 px inside. Playwright's own Chromium, --disable-features=IsolateSandboxedIframes or a real
 * scale (--force-device-scale-factor with viewport: null) keep the widths the same.
 */

/** The frames on the page that are drawn, each with its width outside and inside. */
async function frameWidths(page) {
  const widths = [];
  for (const element of await page.locator("iframe").elementHandles()) {
    const outside = await element.evaluate((frame) => (frame.checkVisibility() ? frame.clientWidth : 0)).catch(() => 0);
    const frame = outside > 0 ? await element.contentFrame() : null;
    const inside = await frame?.evaluate(() => innerWidth).catch(() => null);
    if (typeof inside === "number") widths.push({ outside, inside });
  }
  return widths;
}

/** One line per frame that is laid out wrong; a frame that is just being resized gets two seconds. */
export async function squeezedFrames(page) {
  for (let attempt = 0; ; attempt++) {
    const wrong = (await frameWidths(page)).filter(({ outside, inside }) => Math.abs(outside - inside) > 2);
    if (!wrong.length || attempt === 8) return wrong.map(({ outside, inside }) => `a page ${outside} px wide is laid out at ${inside} px`);
    await page.waitForTimeout(250);
  }
}

export async function assertFrameWidths(page, picture) {
  const wrong = await squeezedFrames(page);
  if (wrong.length) throw new Error(`${picture}: ${wrong.join("; ")} (tools/frame-width.mjs)`);
}
